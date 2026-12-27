'use strict';

/* Android-App (Capacitor): Seite und Daten liegen im Paket, es gibt keinen lokalen Server. */
const IS_APP = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
if (IS_APP) document.documentElement.classList.add('app-mode');

/* ============================================================ Helfer */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const DEFAULT_COLORS = ['#33333d', '#222228', '#3f3f4b'];

const collator = new Intl.Collator('de', { sensitivity: 'base', numeric: true });

function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase();
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initials(album) {
  const words = String(album.artist || '?').replace(/\(.*?\)/g, '').trim().split(/\s+/).slice(0, 2);
  return words.map((w) => w[0] || '').join('').toUpperCase() || 'LP';
}

function fmtDate(iso) {
  if (!iso) return 'unbekannt';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function slug(s) {
  return norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'setliste';
}

/* 'rgb(r,g,b)' aus '#rrggbb' – fuer die dynamische Akzentfarbe der Oberflaeche */
function rgbTuple(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/* Farbe fuer den Hintergrund-Glow: dunkle/schmutzige Toene anheben, damit die
   Farbwechsel im Hintergrund wirklich sichtbar sind. */
function vivid(hex) {
  const rgb = rgbTuple(hex);
  if (!rgb) return hex;
  let [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const l = (max + min) / 2;
  let s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  s = Math.min(1, Math.max(s, 0.78));
  const L = Math.min(0.62, Math.max(0.46, l + 0.1));
  const c = (1 - Math.abs(2 * L - 1)) * s;
  const hp = h / 60;
  const xx = c * (1 - Math.abs((hp % 2) - 1));
  let rr = 0, gg = 0, bb = 0;
  if (hp < 1) [rr, gg, bb] = [c, xx, 0];
  else if (hp < 2) [rr, gg, bb] = [xx, c, 0];
  else if (hp < 3) [rr, gg, bb] = [0, c, xx];
  else if (hp < 4) [rr, gg, bb] = [0, xx, c];
  else if (hp < 5) [rr, gg, bb] = [xx, 0, c];
  else [rr, gg, bb] = [c, 0, xx];
  const m = L - c / 2;
  const to = (v) => Math.round(Math.max(0, Math.min(1, v + m)) * 255).toString(16).padStart(2, '0');
  return `#${to(rr)}${to(gg)}${to(bb)}`;
}

function download(name, text, type) {
  const blob = new Blob([text], { type: type || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ============================================================ Zustand */
const SORT_FIELDS = [
  { key: 'added', label: 'Hinzugefügt' },
  { key: 'year', label: 'Erscheinungsjahr' },
  { key: 'artist', label: 'Artist' },
  { key: 'title', label: 'Titel' },
  { key: 'genre', label: 'Genre' },
  { key: 'label', label: 'Label' },
];
const SORT_SHORT = { added: 'Zuletzt', year: 'Jahr', artist: 'Artist', title: 'Titel', genre: 'Genre', label: 'Label' };

const app = {
  albums: [],
  view: [],
  index: 0,
  query: '',
  sort: { key: 'added', dir: 'desc' },
  filters: { genre: [], style: [], label: [], decade: [], medium: [], tags: [] },
  mode: 'flow',
  meta: null,
  idle: true,
  sets: [],
  activeSet: null,
  detailAlbum: null,
  cards: new Map(),
  facets: { genre: [], style: [], label: [], decade: [] },
  trackmeta: {},
  tags: {},
  setopts: { target: 60 },
  cw: 340,
  gridDirty: true,
  glassDirty: true,
  lastFocus: null,
};

const KEY_UI = 'lpb.ui.v1';
const KEY_SETS = 'lpb.sets.v1';
const KEY_TRACKMETA = 'lpb.trackmeta.v1';
const KEY_TAGS = 'lpb.tags.v1';
const KEY_SETOPTS = 'lpb.setopts.v1';

/* ============================================================ App-Speicher (Daten vom Server) */
/* In der Android-App stecken Sammlung und Cover nicht im Paket: sie werden einmal vom Server
   (app_server.py --lan oder ein beliebiger Webspace) geholt und im App-Ordner gespeichert.
   Danach laeuft alles offline. Der Server liefert nur statische Dateien. */
const STORE = { dir: 'lpb', base: '', files: new Set(), covers: new Set(), url: '', ready: false };
const KEY_SRC = 'lpb.src';

function capPlugin(name) {
  const cap = window.Capacitor;
  if (!cap) return null;
  return (cap.Plugins && cap.Plugins[name]) || (typeof cap.registerPlugin === 'function' ? cap.registerPlugin(name) : null);
}

function convSrc(abs) {
  return window.Capacitor && window.Capacitor.convertFileSrc ? window.Capacitor.convertFileSrc(abs) : abs;
}

function normServerUrl(value) {
  let s = String(value || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s.replace(/\/+$/, '').replace(/\/index\.html$/i, '');
}

async function storeInit() {
  if (!IS_APP) return;
  try { STORE.url = localStorage.getItem(KEY_SRC) || ''; } catch (err) { STORE.url = ''; }
  const F = capPlugin('Filesystem');
  if (!F) { STORE.ready = true; return; }
  try {
    await F.mkdir({ path: STORE.dir, directory: 'DATA', recursive: true }).catch(() => {});
    const uri = await F.getUri({ path: STORE.dir, directory: 'DATA' });
    STORE.base = String(uri.uri || '').replace(/\/+$/, '');
  } catch (err) { STORE.base = ''; }
  try {
    const list = await F.readdir({ path: STORE.dir, directory: 'DATA' });
    STORE.files = new Set((list.files || []).filter((f) => f.type === 'file').map((f) => f.name));
  } catch (err) { STORE.files = new Set(); }
  try {
    const list = await F.readdir({ path: `${STORE.dir}/covers`, directory: 'DATA' });
    STORE.covers = new Set((list.files || []).filter((f) => f.type === 'file').map((f) => f.name));
  } catch (err) { STORE.covers = new Set(); }
  STORE.ready = true;
}

function storeHas(name) {
  return IS_APP && STORE.ready && STORE.files.has(name);
}

/* Cover-Pfad ("covers/123.jpg") auf die Datei im App-Speicher umbiegen; leer heisst: fehlt. */
function storeCoverSrc(cover) {
  const rel = String(cover || '');
  if (!rel.startsWith('covers/') || !STORE.base) return '';
  const name = rel.slice(7);
  if (!STORE.covers.has(name)) return '';
  return convSrc(`${STORE.base}/covers/${name}`);
}

async function storeJson(name) {
  const res = await fetch(convSrc(`${STORE.base}/${name}`), { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/* JSON aus dem App-Speicher, sonst die im Paket mitgelieferte Datei. */
async function loadJsonFile(name) {
  if (storeHas(name)) {
    try { return await storeJson(name); } catch (err) { /* faellt auf die Paket-Datei zurueck */ }
  }
  const res = await fetch(name, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/* Holt Sammlung, Cover und die Zusatzdateien vom Server in den App-Speicher.
   o = { url (input), stage, count, bar, fill, err } – alles optional ausser url. */
async function appPullData(o) {
  const F = capPlugin('Filesystem');
  const say = (text, count) => {
    if (o.stage) o.stage.textContent = text;
    if (o.count !== undefined && o.count !== null) o.count.textContent = count || '';
  };
  const prog = (done, total) => {
    if (!o.bar || !o.fill) return;
    if (!total) { o.bar.classList.add('indet'); return; }
    o.bar.classList.remove('indet');
    o.fill.style.width = `${Math.round((done / total) * 100)}%`;
  };
  const fail = (msg) => {
    if (o.err) { o.err.hidden = !msg; o.err.textContent = msg || ''; }
    return false;
  };
  fail('');
  if (!F) return fail('Kein Zugriff auf den App-Speicher.');
  /* Android 17 sperrt das Heimnetz, bis der Nutzer „Lokales Netzwerk“ erlaubt. */
  const LN = capPlugin('LocalNet');
  if (LN && typeof LN.request === 'function') {
    try {
      const grant = await LN.request();
      if (grant && grant.granted === false) {
        return fail('Die App braucht die Berechtigung „Lokales Netzwerk“. Bitte im Android-Dialog zustimmen und erneut versuchen.');
      }
    } catch (err) { /* aeltere Android-Versionen kennen die Berechtigung nicht */ }
  }
  const base = normServerUrl(o.url && o.url.value);
  if (!base) return fail('Bitte die Adresse des Servers eintragen, z. B. http://192.168.1.20:8765');
  if (o.url) o.url.value = base;
  try { localStorage.setItem(KEY_SRC, base); } catch (err) { /* egal */ }
  STORE.url = base;

  await F.mkdir({ path: STORE.dir, directory: 'DATA', recursive: true }).catch(() => {});
  if (!STORE.base) {
    try {
      const uri = await F.getUri({ path: STORE.dir, directory: 'DATA' });
      STORE.base = String(uri.uri || '').replace(/\/+$/, '');
    } catch (err) { return fail('Der App-Speicher ist nicht erreichbar.'); }
  }
  const localJson = async (name) => {
    const res = await fetch(convSrc(`${STORE.base}/${name}`), { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };

  say('Sammlung wird geholt …');
  prog(0, 0);
  try {
    await F.downloadFile({ url: `${base}/collection.json`, path: `${STORE.dir}/collection.json`, directory: 'DATA' });
  } catch (err) {
    const detail = err && err.message ? ` (${err.message})` : '';
    return fail(`Server nicht erreichbar${detail}: ${base}`);
  }
  let data = null;
  try { data = await localJson('collection.json'); } catch (err) { data = null; }
  if (!data || !Array.isArray(data.albums) || !data.albums.length) {
    await F.deleteFile({ path: `${STORE.dir}/collection.json`, directory: 'DATA' }).catch(() => {});
    return fail(`Unter ${base} liegt keine Sammlung (collection.json).`);
  }
  STORE.files.add('collection.json');

  const covers = Array.from(new Set(
    data.albums
      .map((a) => String(a.cover || ''))
      .filter((c) => c.startsWith('covers/'))
      .map((c) => c.slice(7)),
  ));
  const todo = covers.filter((n) => !STORE.covers.has(n));
  let failed = 0;
  if (todo.length) {
    await F.mkdir({ path: `${STORE.dir}/covers`, directory: 'DATA', recursive: true }).catch(() => {});
    say('Cover werden geholt …', `0 / ${todo.length}`);
    prog(0, todo.length);
    let done = 0;
    const queue = todo.slice();
    const worker = async () => {
      while (queue.length) {
        const name = queue.shift();
        try {
          await F.downloadFile({ url: `${base}/covers/${name}`, path: `${STORE.dir}/covers/${name}`, directory: 'DATA' });
          STORE.covers.add(name);
        } catch (err) {
          failed += 1;
        }
        done += 1;
        if (done % 4 === 0 || !queue.length) {
          prog(done, todo.length);
          if (o.count) o.count.textContent = `${done} / ${todo.length}`;
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  }

  say('Vorschauen, Trivia, Lücken …');
  prog(0, 0);
  for (const name of ['previews.json', 'trivia.json', 'gaps.json']) {
    try {
      await F.downloadFile({ url: `${base}/${name}`, path: `${STORE.dir}/${name}`, directory: 'DATA' });
      STORE.files.add(name);
    } catch (err) {
      if (STORE.files.has(name)) {
        await F.deleteFile({ path: `${STORE.dir}/${name}`, directory: 'DATA' }).catch(() => {});
        STORE.files.delete(name);
      }
    }
  }
  prog(1, 1);
  say(failed ? `Fertig – ${failed} Cover fehlten auf dem Server` : 'Fertig', `${data.albums.length} Alben`);
  return true;
}

/* ============================================================ Laden */
async function loadCollection() {
  let data;
  try {
    data = await loadJsonFile('collection.json');
    if (!data || !Array.isArray(data.albums)) throw new Error('collection.json ohne Alben');
  } catch (err) {
    $('#npTitle').textContent = 'Keine Sammlung gefunden';
    $('#npArtist').textContent = 'Setup offen';
    $('#npMeta').innerHTML = IS_APP
      ? 'Über ☰ → Datensätze holen die Server-Adresse eintragen.'
      : 'Bitte zuerst <code>python sync.py</code> ausführen (Token in <code>.env</code>).';
    throw err;
  }
  app.dataFromStore = storeHas('collection.json');
  app.meta = data.meta || {};
  app.albums = (data.albums || []).map(normalizeAlbum);
  if (app.meta.fixture) {
    $('#npArtist').textContent = 'Demo-Daten';
    const btn = $('#demoConnect');
    if (btn) btn.hidden = false;
    toast('Demo-Daten aktiv – noch kein echter Sync gelaufen');
  }
}

function normalizeAlbum(a) {
  const colors = Array.isArray(a.colors) && a.colors.length ? a.colors : DEFAULT_COLORS;
  const tracklist = Array.isArray(a.tracklist) ? a.tracklist : [];
  const labels = Array.isArray(a.labels) ? a.labels : [];
  const year = Number(a.year) || 0;
  const mediums = Array.from(new Set(
    (Array.isArray(a.formats) ? a.formats : [])
      .map((f) => String(f && f.name ? f.name : '').trim())
      .filter((n) => n && n.toLowerCase() !== 'all media'),
  ));
  const blob = norm([
    a.artist, a.title, a.label, a.catno,
    (a.genres || []).join(' '), (a.styles || []).join(' '), mediums.join(' '),
    labels.map((l) => l.name || '').join(' '),
    tracklist.map((t) => t.title || '').join(' '),
  ].join(' '));
  return Object.assign({}, a, {
    colors,
    /* In der App liegen Cover im App-Speicher (vom Server geholt), nicht im Paket. */
    cover: (IS_APP && app.dataFromStore) ? storeCoverSrc(a.cover) : a.cover,
    tracklist,
    labels,
    genres: a.genres || [],
    styles: a.styles || [],
    year,
    mediums,
    medium: mediums[0] || '',
    decade: year ? Math.floor(year / 10) * 10 : 0,
    blob,
    key: String(a.instance_id != null ? a.instance_id : a.release_id),
  });
}

/* ============================================================ Filter + Sort */
function applyFilter() {
  const q = norm(app.query).trim();
  const f = app.filters;
  const out = app.albums.filter((a) => {
    if (f.genre.length && !a.genres.some((g) => f.genre.includes(g))) return false;
    if (f.style.length && !a.styles.some((s) => f.style.includes(s))) return false;
    if (f.label.length && !f.label.includes(a.label)) return false;
    if (f.decade.length) {
      const d = a.year ? String(a.decade) : 'unbekannt';
      if (!f.decade.includes(d)) return false;
    }
    if (f.tags.length && !tagsOf(a).some((t) => f.tags.includes(t))) return false;
    if (f.medium.length && !a.mediums.some((m) => f.medium.includes(m))) return false;
    if (q && !a.blob.includes(q)) return false;
    return true;
  });
  out.sort(compareAlbums);
  app.view = out;
  validateSetlists();
}

function compareAlbums(a, b) {
  const { key, dir } = app.sort;
  let v = 0;
  if (key === 'year') {
    if (!a.year && !b.year) v = 0;
    else if (!a.year) return 1;      // Alben ohne Jahr immer ans Ende
    else if (!b.year) return -1;
    else v = a.year - b.year;
  } else if (key === 'added') v = String(a.added || '').localeCompare(String(b.added || ''));
  else if (key === 'genre') v = collator.compare(a.genres.join(', '), b.genres.join(', '));
  else if (key === 'label') v = collator.compare(a.label || '', b.label || '');
  else if (key === 'artist') v = collator.compare(a.artist || '', b.artist || '');
  else v = collator.compare(a.title || '', b.title || '');
  if (v === 0) v = collator.compare(a.artist || '', b.artist || '') || collator.compare(a.title || '', b.title || '');
  return dir === 'asc' ? v : -v;
}

function buildFacets() {
  const count = (fn) => {
    const map = new Map();
    app.albums.forEach((a) => {
      const vals = fn(a);
      const seen = new Set();
      vals.forEach((v) => {
        if (!v || seen.has(v)) return;
        seen.add(v);
        map.set(v, (map.get(v) || 0) + 1);
      });
    });
    return Array.from(map.entries()).sort((x, y) => y[1] - x[1] || collator.compare(x[0], y[0]));
  };
  app.facets = {
    genre: count((a) => a.genres),
    style: count((a) => a.styles),
    label: count((a) => [a.label]),
    medium: count((a) => a.mediums),
    decade: count((a) => [a.year ? String(a.decade) : 'unbekannt'])
      .sort((x, y) => (x[0] === 'unbekannt' ? 1 : y[0] === 'unbekannt' ? -1 : parseInt(x[0], 10) - parseInt(y[0], 10))),
    tags: allTags(),
  };
}

/* ============================================================ Rendern: Buehne */
/* Dynamik im Cover-Flow: Karten folgen dem Zeiger/Finger live mit, neigen sich
   leicht zum Zeiger hin und rasten beim Loslassen ein. */
const flowDrag = { active: false, id: null, x0: 0, y0: 0, dx: 0, moved: false, suppress: false };

function resetFlow() {
  stopFlowAnim();
  $('#flow').innerHTML = '';
  app.cards.clear();
  app.gridDirty = true;
  app.glassDirty = true;
  flowAnim.center = app.index;
  flowAnim.target = app.index;
}

function makeCard(pos) {
  const album = app.view[pos];
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'card';
  el.dataset.pos = String(pos);
  el.setAttribute('role', 'option');

  const media = document.createElement('span');
  media.className = 'card-media';
  media.style.setProperty('--c1', album.colors[0]);
  media.style.setProperty('--c2', album.colors[1] || album.colors[0]);

  if (album.cover) {
    const img = document.createElement('img');
    img.src = album.cover;
    img.alt = `Cover von ${album.artist} – ${album.title}`;
    img.decoding = 'async';
    img.draggable = false;
    img.onerror = () => {
      img.remove();
      media.classList.add('is-empty');
      media.innerHTML = `<span class="ph">${esc(initials(album))}</span>`;
    };
    media.appendChild(img);
  } else {
    media.classList.add('is-empty');
    media.innerHTML = `<span class="ph">${esc(initials(album))}</span>`;
  }
  el.appendChild(media);
  el.addEventListener('click', () => {
    if (flowDrag.suppress) return;
    const p = Number(el.dataset.pos);
    if (p === flowBase() && !flowAnim.raf) openDetail(app.view[p]);
    else stepFlow(p - flowBase());
  });
  return el;
}

function renderFlow() {
  const flow = $('#flow');
  if (!app.view.length) {
    flow.querySelectorAll('.card').forEach((c) => c.remove());
    app.cards.clear();
    return;
  }
  syncFlowCards(app.index);
  layoutFlow(app.index);
}

/* Kartenbestand um `center` sicherstellen: nur so viele Cover im DOM, wie in
   Sicht sind – plus je eines, das beim Ziehen oder Drehen schon hereinkommt. */
function syncFlowCards(center) {
  const flow = $('#flow');
  const w = flow.clientWidth || 900;
  const h = flow.clientHeight || 520;
  const cw = Math.round(Math.max(150, Math.min(h * (w < 760 ? 0.52 : 0.66), w * (w < 760 ? 0.56 : 0.42), 520)));
  app.cw = cw;
  flow.style.setProperty('--cw', cw + 'px');
  const maxOff = cw > 400 ? 4 : cw > 300 ? 3 : 2;
  const base = Math.round(center);

  const need = new Set();
  for (let o = -(maxOff + 1); o <= maxOff + 1; o++) {
    const p = base + o;
    if (p >= 0 && p < app.view.length) need.add(p);
  }
  for (const [pos, el] of Array.from(app.cards)) {
    if (!need.has(pos)) {
      el.remove();
      app.cards.delete(pos);
    }
  }
  need.forEach((pos) => {
    if (!app.cards.has(pos)) {
      const el = makeCard(pos);
      app.cards.set(pos, el);
      flow.appendChild(el);
    }
  });
  return cw;
}

/* Karten anordnen. `center` darf krumm sein (app.index + Zieh-Anteil): dann
   drehen sich die Cover waehrend des Ziehens mit, statt nur seitlich zu rutschen. */
function layoutFlow(center) {
  const cw = app.cw;
  app.cards.forEach((el, pos) => {
    const album = app.view[pos];
    const o = pos - center;
    const dist = Math.abs(o);
    const x = o * cw * 0.60;
    const scale = Math.max(0.5, 1 - dist * 0.14);
    const rot = o * -22;
    const z = -dist * 150;
    const op = Math.max(0, 1 - dist * 0.21);
    el.style.transform = `translate(-50%,-50%) translate3d(${x.toFixed(1)}px,0,${z.toFixed(1)}px) rotateY(calc(${rot.toFixed(2)}deg + var(--tilt-y,0deg))) rotateX(var(--tilt-x,0deg)) scale(${scale.toFixed(3)})`;
    el.style.opacity = op.toFixed(3);
    el.style.zIndex = String(Math.round(100 - dist));
    el.style.filter = dist > 0.05 ? `brightness(${(1 - dist * 0.16).toFixed(2)}) saturate(${(1 - dist * 0.18).toFixed(2)})` : 'none';
    el.classList.toggle('is-active', dist < 0.5);
    el.dataset.offset = String(o);
    el.setAttribute('aria-selected', dist < 0.5 ? 'true' : 'false');
    el.tabIndex = dist < 0.5 ? 0 : -1;
    const kind = o === 0 ? 'aktuelle Auswahl, Details öffnen' : o < 0 ? 'vorheriges Album' : 'nächstes Album';
    el.setAttribute('aria-label', `${album.artist} – ${album.title}${album.year ? ` (${album.year})` : ''}, ${kind}`);
  });
}

/* Zieh-Anteil (in Alben) auf die Karten legen */
function dragFlowTo(frac) {
  layoutFlow(app.index + frac);
}

/* Weicher Wechsel per Pfeiltaste, Rad oder Pfeilknopf: derselbe Weg wie beim
   Ziehen, nur automatisch – der Flow dreht sich von der aktuellen Stellung
   zum Ziel, die Cover wandern also genauso durch die Perspektive. */
const flowAnim = { raf: 0, center: 0, target: 0 };

function reduceMotion() {
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function stopFlowAnim() {
  if (flowAnim.raf) cancelAnimationFrame(flowAnim.raf);
  flowAnim.raf = 0;
  const flow = $('#flow');
  if (flow) flow.classList.remove('flow-anim');
}

/* Stellung, von der ein Schritt ausgeht: laufendes Ziel, sonst die Auswahl */
function flowBase() {
  return flowAnim.raf ? flowAnim.target : app.index;
}

function stepFlow(delta) {
  if (!app.view.length || !delta || flowDrag.active) return;
  const goal = Math.max(0, Math.min(app.view.length - 1, flowBase() + delta));
  if (goal === flowBase()) return;
  const flow = $('#flow');
  if (app.mode !== 'flow' || !flow) {
    stopFlowAnim();
    setIndex(goal);
    return;
  }
  const from = flowAnim.raf ? flowAnim.center : app.index;
  cancelAnimationFrame(flowAnim.raf);
  flowAnim.target = goal;
  flow.classList.add('flow-anim');
  flowAnim.center = from;
  const dist = Math.abs(goal - from);
  /* Wer Bewegung reduziert haben will, bekommt nur einen kurzen Weg. */
  const dur = reduceMotion() ? 150 : 380 + Math.min(320, dist * 230);
  const ease = (p) => 1 - Math.pow(1 - p, 3);
  const t0 = performance.now();
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    flowAnim.center = from + (goal - from) * ease(p);
    syncFlowCards(flowAnim.center);
    layoutFlow(flowAnim.center);
    if (p < 1) {
      flowAnim.raf = requestAnimationFrame(tick);
      return;
    }
    flowAnim.raf = 0;
    flowAnim.center = goal;
    flow.classList.remove('flow-anim');
    layoutFlow(goal);
    setIndex(goal);
  };
  flowAnim.raf = requestAnimationFrame(tick);
}

/* Fokus nach dem Schliessen eines Fensters zurueckgeben, statt auf <body> zu fallen */
function focusBack(el) {
  if (!el || !el.isConnected || el === document.body) return;
  if (el.offsetParent === null && el.getClientRects().length === 0) return;
  el.focus({ preventScroll: true });
}

let lastGlow = '';
function updateGlow(album) {
  if (!album) return;
  const c = album.colors && album.colors.length ? album.colors : DEFAULT_COLORS;
  const key = c.join('|');
  if (key === lastGlow) return;
  lastGlow = key;
  const [a, b = a, d = a] = c;
  $('.glow-a').style.backgroundColor = vivid(a);
  $('.glow-b').style.backgroundColor = vivid(b);
  $('.glow-c').style.backgroundColor = vivid(d);

  /* Akzentfarbe fuer Glas-Hintergrund, Fortschrittsbalken und Badges:
     die Oberflaeche faerbt sich nach dem Album, das gerade vorne steht. */
  const root = document.documentElement.style;
  const set = (name, value) => value && root.setProperty(name, value);
  set('--accent-a', a);
  set('--accent-b', b);
  set('--accent-c', d);
  [[a, '--accent-a-soft', 0.16], [b, '--accent-b-soft', 0.11], [d, '--accent-c-soft', 0.10]].forEach(([hex, name, alpha]) => {
    const rgb = rgbTuple(hex);
    if (rgb) set(name, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`);
  });
}

function updateNowPlaying() {
  const album = app.view[app.index];
  if (!album) {
    $('#npArtist').textContent = 'Ergebnis';
    $('#npTitle').textContent = app.albums.length ? 'Keine Alben für diese Auswahl' : 'Sammlung wird geladen …';
    $('#npMeta').textContent = app.albums.length ? 'Filter oder Suche anpassen.' : '';
    $('#slider').value = '0';
    $('#slider').max = '0';
    $('#scrubPos').textContent = '0 / 0';
    updateDock();
    return;
  }
  $('#npArtist').textContent = album.artist;
  $('#npTitle').textContent = album.title;
  const bits = [];
  if (album.year) bits.push(album.year);
  if (album.label) bits.push(album.label);
  if (album.format) bits.push(album.format);
  $('#npMeta').textContent = bits.join('  ·  ');
  $('#scrubPos').textContent = `${app.index + 1} / ${app.view.length}`;
  const slider = $('#slider');
  slider.max = String(Math.max(0, app.view.length - 1));
  slider.value = String(app.index);
  updateStar();
  updateDock();
  updatePreviewChip(app.detailAlbum || album);
  const active = $('#detail');
  if (!active.hidden && app.detailAlbum) {
    /* Detail bleibt bewusst stehen, wenn per Tastatur geblaettert wird */
  }
}

function updateStar() {
  const album = app.view[app.index];
  const set = activeSetlist();
  const inSet = !!(album && set && set.items.some((i) => i.iid === album.key));
  const btn = $('#starBtn');
  btn.setAttribute('aria-pressed', inSet ? 'true' : 'false');
  $('#starIcon').textContent = inSet ? '★' : '☆';
  $('#starLabel').textContent = inSet ? 'Gemerkt' : 'Setliste';
  $('#setBadge').textContent = String(set ? set.items.length : 0);
  const d = $('#dStar');
  const album2 = app.detailAlbum;
  const inSet2 = !!(album2 && set && set.items.some((i) => i.iid === album2.key));
  d.setAttribute('aria-pressed', inSet2 ? 'true' : 'false');
  d.textContent = inSet2 ? '★ In Setliste' : '☆ Setliste';
}

function setIndex(i, opts) {
  if (!app.view.length) return;
  const next = Math.max(0, Math.min(app.view.length - 1, i));
  if (next === app.index && app.cards.size) return;
  if (PV.current) stopPreview();
  app.index = next;
  renderFlow();
  updateNowPlaying();
  updateGlow(app.view[next]);
  saveUI();
  wakeIdle();
  flowAnim.center = next;
  flowAnim.target = next;
  if (opts && opts.focus) {
    const card = app.cards.get(next);
    if (card) card.focus({ preventScroll: true });
  }
}

function randomAlbum() {
  if (!app.view.length) return;
  let next = app.index;
  for (let k = 0; k < 12 && next === app.index; k += 1) next = Math.floor(Math.random() * app.view.length);
  toast(`Zufall: ${app.view[next].artist} – ${app.view[next].title}`);
  stepFlow(next - flowBase());
}

/* ============================================================ GUI-Aufbau */
function renderCount() {
  const total = app.albums.length;
  const shown = app.view.length;
  $('#countLabel').textContent = shown === total ? `${total} Alben` : `${shown} von ${total}`;
  const active = Object.values(app.filters).reduce((n, arr) => n + arr.length, 0);
  const badge = $('#filterBadge');
  badge.hidden = active === 0;
  badge.textContent = String(active);
  $('#filterBtn').setAttribute('aria-expanded', String(!$('#filterPanel').hidden));
  $('#sortBtn').setAttribute('aria-expanded', String(!$('#sortPanel').hidden));
  const menuBtn = $('#menuBtn');
  if (menuBtn) menuBtn.setAttribute('aria-expanded', String(!$('#menuPanel').hidden));
}

function renderFilterPanel(force) {
  const body = $('#filterBody');
  // Nur neu aufbauen, wenn noetig: ein Rebuild waehrend eines Klicks loest das
  // Panel vom Event-Ziel und die Klick-Auswertung schliesst es faelschlich.
  const existing = body.querySelectorAll('.chip');
  if (!force && existing.length) {
    existing.forEach((chip) => {
      const active = app.filters[chip.dataset.group].includes(chip.dataset.value);
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    return;
  }
  const groups = [
    { key: 'medium', title: 'Medium' },
    { key: 'genre', title: 'Genre' },
    { key: 'style', title: 'Style' },
    { key: 'label', title: 'Label' },
    { key: 'decade', title: 'Jahrzehnt' },
    { key: 'tags', title: 'Tags' },
  ];
  body.innerHTML = groups.map((g) => {
    const entries = app.facets[g.key] || [];
    if (!entries.length) return '';
    const chips = entries.map(([value, n]) => {
      const on = app.filters[g.key].includes(value);
      const label = g.key === 'decade'
        ? (value === 'unbekannt' ? 'Unbekannt' : `${value}er`)
        : value;
      return `<button class="chip" type="button" data-group="${g.key}" data-value="${esc(value)}" aria-pressed="${on}">${esc(label)}<em>${n}</em></button>`;
    }).join('');
    return `<div class="fgroup"><h3>${g.title}</h3><div class="chips">${chips}</div></div>`;
  }).join('') || '<p class="tracks-empty">Keine Filterwerte vorhanden.</p>';
}

function renderSortPanel() {
  $('#sortBody').innerHTML = `<div class="sortrow">${SORT_FIELDS.map((f) => {
    const active = app.sort.key === f.key;
    const arrow = active ? (app.sort.dir === 'asc' ? '↑ aufsteigend' : '↓ absteigend') : '';
    return `<button class="sortopt" type="button" role="menuitemradio" aria-checked="${active}" data-sort="${f.key}">${f.label}<span>${arrow}</span></button>`;
  }).join('')}</div>`;
  $('#sortBtn').innerHTML = `<span class="sort-label">${SORT_SHORT[app.sort.key]}</span> <span id="sortDir">${app.sort.dir === 'asc' ? '↑' : '↓'}</span>`;
  $('#sortBtn').setAttribute('aria-label', `Sortierung: ${SORT_SHORT[app.sort.key]} ${app.sort.dir === 'asc' ? 'aufsteigend' : 'absteigend'}`);
  $('#sortBtn').title = `Sortierung: ${SORT_SHORT[app.sort.key]} ${app.sort.dir === 'asc' ? 'aufsteigend' : 'absteigend'}`;
}

function renderGrid() {
  if (!app.gridDirty) return;
  const grid = $('#grid');
  const frag = document.createDocumentFragment();
  if (!app.view.length) {
    const p = document.createElement('p');
    p.className = 'tracks-empty';
    p.textContent = 'Keine Alben für diese Auswahl.';
    frag.appendChild(p);
  }
  app.view.forEach((album, pos) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gitem';
    btn.dataset.pos = String(pos);
    const cover = document.createElement('span');
    cover.className = 'gcover';
    cover.style.setProperty('--c1', album.colors[0]);
    cover.style.setProperty('--c2', album.colors[1] || album.colors[0]);
    if (album.cover) {
      const img = document.createElement('img');
      img.src = album.cover;
      img.alt = `Cover von ${album.artist} – ${album.title}`;
      img.loading = 'lazy';
      img.decoding = 'async';
      cover.appendChild(img);
    } else {
      cover.classList.add('is-empty');
      cover.innerHTML = `<span>${esc(initials(album))}</span>`;
    }
    const star = document.createElement('span');
    star.className = 'gstar';
    star.setAttribute('role', 'button');
    star.setAttribute('tabindex', '-1');
    const set = activeSetlist();
    const inSet = !!(set && set.items.some((i) => i.iid === album.key));
    star.setAttribute('aria-pressed', inSet ? 'true' : 'false');
    star.textContent = inSet ? '★' : '☆';
    star.title = inSet ? 'Aus Setliste entfernen' : 'Zur Setliste';
    star.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleInSet(album);
      star.setAttribute('aria-pressed', 'false');
    });
    cover.appendChild(star);
    const meta = document.createElement('span');
    meta.className = 'gmeta';
    meta.innerHTML = `<span class="ga">${esc(album.artist)}</span><span class="gt">${esc(album.title)}</span>`;
    btn.append(cover, meta);
    btn.addEventListener('click', () => {
      app.index = pos;
      openDetail(album);
      updateNowPlaying();
      updateGlow(album);
      renderFlow();
    });
    frag.appendChild(btn);
  });
  grid.innerHTML = '';
  grid.appendChild(frag);
  app.gridDirty = false;
}

function renderAll() {
  renderCount();
  renderFilterPanel();
  renderSortPanel();
  renderFlow();
  updateNowPlaying();
  updateGlow(app.view[app.index]);
  if (app.mode === 'grid') renderGrid();
  if (app.mode === 'glass') renderGlass();
}

/* ============================================================ Glas-Ansicht */
function renderGlass() {
  const grid = $('#glassGrid');
  if (!grid) return;
  if (!app.glassDirty && grid.childElementCount) {
    updateDock();
    return;
  }
  const frag = document.createDocumentFragment();
  app.view.forEach((album, pos) => {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'gtile';
    tile.dataset.pos = String(pos);
    tile.style.setProperty('--c1', album.colors[0]);
    tile.style.setProperty('--c2', album.colors[1] || album.colors[0]);
    tile.setAttribute('aria-label', `${album.artist} – ${album.title}${album.year ? ` (${album.year})` : ''}, Details öffnen`);

    const media = document.createElement('span');
    media.className = 'gtile-media';
    if (album.cover) {
      const img = document.createElement('img');
      img.src = album.cover;
      img.alt = `Cover von ${album.artist} – ${album.title}`;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = () => {
        img.remove();
        media.classList.add('is-empty');
        media.innerHTML = `<span>${esc(initials(album))}</span>`;
      };
      media.appendChild(img);
    } else {
      media.classList.add('is-empty');
      media.innerHTML = `<span>${esc(initials(album))}</span>`;
    }

    const sheen = document.createElement('span');
    sheen.className = 'gtile-sheen';
    const cap = document.createElement('span');
    cap.className = 'gtile-cap';
    cap.innerHTML = `<span class="g-artist">${esc(album.artist)}</span><span class="g-title">${esc(album.title)}</span>`;

    tile.append(media, sheen, cap);
    tile.addEventListener('click', () => {
      app.index = pos;
      updateNowPlaying();
      updateGlow(album);
      openDetail(album);
    });
    tile.addEventListener('pointermove', (ev) => {
      const rect = tile.getBoundingClientRect();
      tile.style.setProperty('--mx', `${(((ev.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
      tile.style.setProperty('--my', `${(((ev.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
    });
    frag.appendChild(tile);
  });
  grid.innerHTML = '';
  grid.appendChild(frag);
  app.glassDirty = false;
  updateDock();
}

function updateDock() {
  const dock = $('#glassDock');
  if (!dock) return;
  const album = app.view[app.index];
  if (!album || app.mode !== 'glass') {
    dock.hidden = true;
    return;
  }
  dock.hidden = false;
  const img = $('#dockCover');
  if (album.cover) {
    img.src = album.cover;
    img.alt = `Cover von ${album.artist} – ${album.title}`;
    img.hidden = false;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
  }
  $('#dockArtist').textContent = album.artist;
  $('#dockTitle').textContent = album.title;
  $('#dockMeta').textContent = [album.year || '—', album.label].filter(Boolean).join(' · ');
  updatePreviewChip(album);
  const tile = $(`.gtile[data-pos="${app.index}"]`);
  if (tile && app.glassDirty === false) {
    const box = tile.getBoundingClientRect();
    if (box.top < 80 || box.bottom > window.innerHeight - 110) {
      tile.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
}

/* ============================================================ Trivia (Wikipedia) */
const TRIV = { data: null, promise: null };

async function loadTrivia(force) {
  if (TRIV.data && !force) return TRIV.data;
  if (!TRIV.promise || force) {
    TRIV.promise = loadJsonFile('trivia.json')
      .catch(() => null)
      .then((data) => {
        TRIV.data = data && data.byRelease ? data : { byRelease: {} };
        return TRIV.data;
      });
  }
  return TRIV.promise;
}

function triviaFor(album) {
  const map = (TRIV.data && TRIV.data.byRelease) || {};
  return album ? map[String(album.release_id)] || null : null;
}

function renderTrivia(album) {
  const box = $('#dTrivia');
  const text = $('#dTriviaText');
  const more = $('#dTriviaMore');
  const src = $('#dTriviaSrc');
  if (!box) return;
  const entry = album ? triviaFor(album) : null;
  if (!entry || !entry.text) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.classList.remove('is-open');
  text.textContent = entry.text;
  more.textContent = 'mehr anzeigen';
  more.setAttribute('aria-expanded', 'false');
  if (entry.url) {
    src.hidden = false;
    src.href = entry.url;
    src.textContent = 'Wikipedia ↗';
    src.title = `${entry.source || 'Wikipedia'}${entry.page ? ` · ${entry.page}` : ''}`;
    src.setAttribute('aria-label', `Quelle: Wikipedia${entry.page ? ` – ${entry.page}` : ''}`);
  } else {
    src.hidden = true;
  }
  /* „mehr anzeigen" nur, wenn der Text nicht in zwei Zeilen passt */
  const check = () => {
    if (box.hidden) return;
    more.hidden = text.scrollHeight <= text.clientHeight + 4;
  };
  requestAnimationFrame(() => requestAnimationFrame(check));
}

function toggleTrivia() {
  const box = $('#dTrivia');
  const more = $('#dTriviaMore');
  const open = box.classList.toggle('is-open');
  more.textContent = open ? 'weniger anzeigen' : 'mehr anzeigen';
  more.setAttribute('aria-expanded', String(open));
}

/* ============================================================ Detail */
function openDetail(album, opts) {
  if (!album) return;
  app.detailAlbum = album;
  app.lastFocus = document.activeElement;
  updateGlow(album);
  const overlay = $('#detail');
  const img = $('#dCover');
  const ph = $('#dPh');
  if (album.cover) {
    img.src = album.cover;
    img.alt = `Cover von ${album.artist} – ${album.title}`;
    img.hidden = false;
    ph.hidden = true;
    $('.sheet').style.setProperty('--cover-bg', `url("${album.cover.replace(/"/g, '%22')}")`);
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    ph.hidden = false;
    ph.textContent = initials(album);
    ph.style.setProperty('--c1', album.colors[0]);
    ph.style.setProperty('--c2', album.colors[1] || album.colors[0]);
    $('.sheet').style.removeProperty('--cover-bg');
  }

  $('#dArtist').textContent = album.artist;
  $('#dTitle').textContent = album.title;
  const sub = [album.year || 'Jahr unbekannt', album.country, album.format].filter(Boolean).join('  ·  ');
  $('#dSub').textContent = sub;

  renderFacts(album);
  renderTracklist(album);
  renderTags();
  renderSuggestions();
  renderTrivia(album);
  loadTrivia().then(() => { if (app.detailAlbum === album) renderTrivia(album); });

  $('#dLink').href = album.discogs_url || `https://www.discogs.com/release/${album.release_id}`;
  const yt = $('#dYt');
  if (yt) {
    const q = [album.artist, album.title].filter(Boolean).join(' ');
    yt.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
  }

  updateStar();
  overlay.hidden = false;
  document.body.style.overflow = 'hidden';
  if (!(opts && opts.fromHash)) setHash(album);
  $('#detailClose').focus({ preventScroll: true });
}

function renderFacts(album) {
  const facts = [];
  facts.push(['Jahr', album.year ? String(album.year) : 'unbekannt']);
  const labels = (album.labels || []).filter((l) => l.name || l.catno);
  facts.push(['Label', labels.length ? labels.map((l) => esc(l.name) + (l.catno ? ` <span style="color:var(--dim)">· ${esc(l.catno)}</span>` : '')).join('<br>') : '—']);
  facts.push(['Katalognr.', album.catno ? esc(album.catno) : '—']);
  facts.push(['Format', album.format ? esc(album.format) : '—']);
  facts.push(['Land', album.country ? esc(album.country) : '—']);
  facts.push(['Genre', album.genres.length ? esc(album.genres.join(', ')) : '—']);
  facts.push(['Styles', album.styles.length ? esc(album.styles.join(', ')) : '—']);
  const bpm = albumBpm(album);
  const key = albumKey(album);
  if (bpm || key) facts.push(['BPM / Key', [key, bpm ? `Ø ${bpm}` : ''].filter(Boolean).join(' · ')]);
  const dur = albumDuration(album);
  if (dur) facts.push(['Laufzeit', fmtDur(dur)]);
  facts.push(['In Sammlung', fmtDate(album.added)]);
  if (album.notes) facts.push(['Release-Notiz', esc(album.notes.length > 300 ? album.notes.slice(0, 300) + '…' : album.notes)]);
  facts.push(['Release', `#${esc(album.release_id)}`]);
  $('#dFacts').innerHTML = facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

function renderTracklist(album) {
  const tracks = album.tracklist || [];
  $('#dTrackCount').textContent = tracks.length ? `${tracks.length}` : '';
  if (!tracks.length) {
    $('#dTracks').innerHTML = '<li class="tracks-empty" style="display:block">Keine Tracklist bei Discogs hinterlegt.</li>';
    return;
  }
  $('#dTracks').innerHTML = tracks.map((t, i) => {
    const m = getTrackMeta(album, i) || {};
    return `<li data-pos="${esc(t.position || '')}">
      <span class="tpv"></span>
      <span class="tp">${esc(t.position || '')}</span>
      <span class="tt">${esc(t.title)}</span>
      <span class="td">${esc(t.duration || '')}</span>
      <span class="tmeta-cell">
        <input class="tmeta t-bpm" data-idx="${i}" type="number" min="40" max="220" step="1" inputmode="numeric" placeholder="BPM" value="${m.bpm ? Number(m.bpm) : ''}" aria-label="BPM für ${esc(t.title)}">
        <input class="tmeta t-key" data-idx="${i}" maxlength="3" placeholder="Key" value="${esc(m.key || '')}" aria-label="Camelot-Key für ${esc(t.title)}">
        <select class="tmeta t-energy" data-idx="${i}" aria-label="Energie für ${esc(t.title)}">
          <option value="">–</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}"${Number(m.energy) === n ? ' selected' : ''}>${n}</option>`).join('')}
        </select>
      </span>
    </li>`;
  }).join('');
  $('#dTracks').classList.toggle('has-pv', !!firstPreviewPos(album));
  decoratePreviews(album);
}

function closeDetail() {
  if ($('#detail').hidden) return;
  stopPreview();
  $('#detail').hidden = true;
  app.detailAlbum = null;
  clearHash();
  document.body.style.overflow = '';
  if (app.lastFocus && app.lastFocus.isConnected) app.lastFocus.focus({ preventScroll: true });
  wakeIdle();
}

/* ============================================================ Vorschau: 30-Sekunden-Clips */
/* Quelle: iTunes-Search-API (siehe sync_previews.py). Es wird nichts gespeichert,
   nur der Clip gestreamt – ein gemeinsames <audio>-Element für die ganze Seite. */
const PV = { byRelease: null, promise: null, audio: null, current: null, metaBase: '' };

function releaseKey(album) {
  return album ? String(album.release_id != null ? album.release_id : album.instance_id) : '';
}

function previewsReady() {
  return !!PV.byRelease;
}

function loadPreviews() {
  if (PV.promise) return PV.promise;
  PV.promise = loadJsonFile('previews.json')
    .catch(() => ({ byRelease: {} }))
    .then((data) => {
      PV.byRelease = (data && data.byRelease) || {};
      refreshPreviewButtons();
      return PV.byRelease;
    })
    .catch(() => {
      PV.byRelease = {};
      refreshPreviewButtons();
      return PV.byRelease;
    });
  return PV.promise;
}

function previewEntry(album) {
  if (!PV.byRelease || !album) return null;
  return PV.byRelease[releaseKey(album)] || null;
}

function previewFor(album, pos) {
  const entry = previewEntry(album);
  if (!entry || !entry.tracks) return null;
  return entry.tracks[String(pos)] || null;
}

function firstPreviewPos(album) {
  const entry = previewEntry(album);
  if (!entry || !entry.tracks) return null;
  for (const t of album.tracklist || []) {
    const pos = String(t.position || '');
    if (pos && entry.tracks[pos]) return pos;
  }
  return Object.keys(entry.tracks)[0] || null;
}

/* Track eines Setlisten-Eintrags, sonst der erste spielbare Track des Albums */
function previewPosForItem(item, album) {
  if (!album) return null;
  if (item && item.track != null) {
    const pos = album.tracklist[item.track] && album.tracklist[item.track].position;
    const key = String(item.track != null && pos != null ? pos : '');
    if (key && previewFor(album, key)) return key;
  }
  return firstPreviewPos(album);
}

/* Vorschau zu einem Setlisten-/Gig-Eintrag starten (laedt previews.json bei Bedarf) */
function playItemPreview(item, album) {
  if (!item || !album) return;
  const go = () => {
    const pos = previewPosForItem(item, album);
    if (!pos) {
      toast('Keine Vorschau gefunden');
      return;
    }
    togglePreview(album, pos);
  };
  if (previewsReady()) go();
  else loadPreviews().then(go);
}

function pvAudio() {
  if (!PV.audio) {
    const a = new Audio();
    a.preload = 'none';
    a.addEventListener('timeupdate', onPreviewTime);
    a.addEventListener('ended', onPreviewEnded);
    a.addEventListener('play', syncPreviewUI);
    a.addEventListener('pause', syncPreviewUI);
    a.addEventListener('error', () => {
      if (!PV.current) return;
      toast('Vorschau nicht abspielbar');
      stopPreview();
    });
    PV.audio = a;
  }
  return PV.audio;
}

function pvClock(v) {
  const s = Math.max(0, Math.floor(Number(v) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function showPvBar(album, pos, item) {
  const bar = $('#pvBar');
  if (!bar || !album) return;
  const img = $('#pvCover');
  if (album.cover) {
    img.src = album.cover;
    img.alt = `Cover von ${album.artist} – ${album.title}`;
    img.hidden = false;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
  }
  const discogsTitle = ((album.tracklist || []).find((t) => String(t.position) === String(pos)) || {}).title;
  $('#pvTrack').textContent = discogsTitle || item.name || album.title;
  PV.metaBase = [album.artist, pos].filter(Boolean).join(' · ');
  updateQueueUi();
  $('#pvFill').style.width = '0%';
  $('#pvTime').textContent = `0:00 / 0:30`;
  bar.hidden = false;
  document.body.classList.add('pv-open');
}

function hidePvBar() {
  const bar = $('#pvBar');
  if (bar) bar.hidden = true;
  document.body.classList.remove('pv-open');
}

function onPreviewTime() {
  if (!PV.current || !PV.audio) return;
  const a = PV.audio;
  const pct = a.duration ? Math.min(1, a.currentTime / a.duration) : 0;
  const row = $(`#dTracks li[data-pos="${PV.current.pos}"]`);
  if (row) row.style.setProperty('--p', pct.toFixed(3));
  const bar = $('#pvBar');
  if (bar && !bar.hidden) {
    $('#pvFill').style.width = `${(pct * 100).toFixed(2)}%`;
    $('#pvTime').textContent = `${pvClock(a.currentTime)} / ${pvClock(a.duration || 30)}`;
  }
  ['#playBtn', '#dPlay', '#dockPlay', '#gigPlay'].forEach((sel) => {
    const el = document.querySelector(sel);
    if (el && el.classList.contains('pv-live')) el.style.setProperty('--p', pct.toFixed(3));
  });
  $$('#setItems .splay.pv-live').forEach((el) => el.style.setProperty('--p', pct.toFixed(3)));
}

function togglePreview(album, pos, opts) {
  if (!album || !pos) return false;
  const item = previewFor(album, pos);
  if (!item) return false;
  if (!(opts && opts.keepQueue)) stopPvQueue();
  const audio = pvAudio();
  const key = releaseKey(album);
  const same = !!(PV.current && PV.current.key === key && PV.current.pos === String(pos));
  if (same && !(opts && opts.restart)) {
    if (audio.paused) audio.play().catch(() => toast('Vorschau nicht abspielbar'));
    else audio.pause();
    return true;
  }
  PV.current = { key, pos: String(pos), title: item.name || '', album };
  audio.src = item.url;
  audio.currentTime = 0;
  audio.play().catch(() => toast('Vorschau nicht abspielbar'));
  showPvBar(album, pos, item);
  syncPreviewUI();
  return true;
}

function stopPreview() {
  stopPvQueue();
  if (PV.audio) PV.audio.pause();
  PV.current = null;
  hidePvBar();
  syncPreviewUI();
}

function toggleAlbumPreview(album) {
  if (!album) return;
  const play = () => {
    const cur = PV.current;
    if (cur && cur.key === releaseKey(album) && PV.audio) {
      if (PV.audio.paused) PV.audio.play().catch(() => toast('Vorschau nicht abspielbar'));
      else stopPreview();
      return;
    }
    const pos = firstPreviewPos(album);
    if (pos) togglePreview(album, pos);
    else toast('Keine Vorschau gefunden');
  };
  if (previewsReady()) play();
  else loadPreviews().then(play);
}

/* Warteschlange: die 30-Sekunden-Vorschauen der Setliste nacheinander hoeren */
const PVQ = { active: false, list: [], at: 0, timer: 0 };

function pvQueueEntries() {
  const set = activeSetlist();
  if (!set) return [];
  const out = [];
  set.items.forEach((item, idx) => {
    const album = albumByKey(item.iid);
    if (!album) return;
    const pos = previewPosForItem(item, album);
    if (pos) out.push({ idx, item, album, pos });
  });
  return out;
}

function updateQueueUi() {
  const btn = $('#pvQueueBtn');
  const label = $('#pvQueueLabel');
  const active = PVQ.active && PVQ.list.length > 0;
  if (btn) btn.setAttribute('aria-pressed', String(active));
  if (label) label.textContent = active ? `Stopp ${PVQ.at + 1}/${PVQ.list.length}` : 'Durchhören';
  const meta = $('#pvMeta');
  if (meta && PV.metaBase) {
    meta.textContent = active ? `${PV.metaBase}  ·  Warteschlange ${PVQ.at + 1}/${PVQ.list.length}` : PV.metaBase;
  }
}

function stopPvQueue() {
  clearTimeout(PVQ.timer);
  PVQ.timer = 0;
  if (!PVQ.active && !PVQ.list.length) return;
  PVQ.active = false;
  PVQ.list = [];
  PVQ.at = 0;
  updateQueueUi();
}

function startPvQueue() {
  const list = pvQueueEntries();
  if (!list.length) {
    toast('Keine Vorschau in dieser Setliste');
    return;
  }
  if (PV.current) stopPreview();          // laufenden Clip beenden, ohne die neue Liste zu loeschen
  PVQ.list = list;
  PVQ.active = true;
  PVQ.at = 0;
  playQueueEntry(0);
}

function playQueueEntry(i) {
  const entry = PVQ.list[i];
  if (!PVQ.active || !entry) {
    const done = PVQ.active;
    stopPvQueue();
    if (done) { stopPreview(); toast('Alle Vorschauen durch'); }
    return;
  }
  PVQ.at = i;
  const ok = togglePreview(entry.album, entry.pos, { keepQueue: true, restart: true });
  if (!ok) { playQueueEntry(i + 1); return; }
  updateQueueUi();
}

/* Clip zu Ende: in der Warteschlange nach kurzer Pause der naechste */
function onPreviewEnded() {
  if (PVQ.active && PVQ.list.length) {
    const next = PVQ.at + 1;
    if (next < PVQ.list.length) {
      if (PV.audio) PV.audio.pause();
      syncPreviewUI();
      clearTimeout(PVQ.timer);
      PVQ.timer = setTimeout(() => { if (PVQ.active) playQueueEntry(next); }, 1500);
      return;
    }
    stopPreview();
    toast('Alle Vorschauen durch');
    return;
  }
  stopPreview();
}

function togglePvQueue() {
  if (PVQ.active) {
    stopPreview();
    return;
  }
  const go = () => startPvQueue();
  if (previewsReady()) go();
  else loadPreviews().then(go);
}

function syncPreviewUI() {
  const cur = PV.current;
  const playing = !!(cur && PV.audio && !PV.audio.paused);
  document.body.classList.toggle('audio-playing', playing);
  const album = app.detailAlbum || app.view[app.index];
  const onAlbum = !!(cur && album && cur.key === releaseKey(album));
  $$('#dTracks li').forEach((li) => {
    const on = !!(cur && album && cur.key === releaseKey(album) && li.dataset.pos === cur.pos);
    li.classList.toggle('pv-on', on);
    li.classList.toggle('pv-live', on && playing);
    if (!on) li.style.setProperty('--p', '0');
  });
  ['#playBtn', '#dPlay', '#dockPlay'].forEach((sel) => {
    const el = document.querySelector(sel);
    if (!el) return;
    el.classList.toggle('pv-live', onAlbum && playing);
    el.setAttribute('aria-pressed', String(onAlbum && playing));
  });

  /* Setliste: der Knopf am Eintrag zeigt Fortschritt und Pause-Zustand */
  const set = activeSetlist();
  $$('#setItems .splay').forEach((btn) => {
    const item = set ? set.items[Number(btn.dataset.idx)] : null;
    const a = item ? albumByKey(item.iid) : null;
    const pos = item ? previewPosForItem(item, a) : null;
    const on = !!(cur && a && cur.key === releaseKey(a) && pos && cur.pos === String(pos));
    btn.classList.toggle('pv-on', on);
    btn.classList.toggle('pv-live', on && playing);
    btn.setAttribute('aria-pressed', String(on && playing));
    if (!on) btn.style.setProperty('--p', '0');
  });

  /* Gig-Modus */
  const gi = $('#gigPlay');
  if (gi) {
    const gItem = gig.open ? gig.items[gig.i] : null;
    const gAlbum = gItem ? albumByKey(gItem.iid) : null;
    const gPos = gItem ? previewPosForItem(gItem, gAlbum) : null;
    const on = !!(cur && gAlbum && cur.key === releaseKey(gAlbum) && gPos && cur.pos === String(gPos));
    gi.classList.toggle('pv-live', on && playing);
    gi.setAttribute('aria-pressed', String(on && playing));
  }

  const tog = $('#pvToggle');
  if (tog) {
    tog.classList.toggle('is-playing', playing);
    tog.setAttribute('aria-label', playing ? 'Pause' : 'Weiterhören');
    tog.setAttribute('aria-pressed', String(playing));
  }
}

function updatePreviewChip(album) {
  const has = !!(PV.byRelease && firstPreviewPos(album));
  ['#playBtn', '#dPlay', '#dockPlay'].forEach((sel) => {
    const el = document.querySelector(sel);
    if (el) el.hidden = !has;
  });
}

function refreshPreviewButtons() {
  updatePreviewChip(app.detailAlbum || app.view[app.index]);
  if (!$('#setPanel').hidden) renderSetItems();
  if (gig.open) renderGig();
  syncPreviewUI();
}

async function decoratePreviews(album) {
  const note = $('#dPvNote');
  await loadPreviews();
  if (!album || app.detailAlbum !== album) return;
  const entry = previewEntry(album);
  let found = 0;
  $$('#dTracks li').forEach((li, i) => {
    const pos = li.dataset.pos || '';
    const item = entry && entry.tracks ? entry.tracks[pos] : null;
    const cell = li.querySelector('.tpv');
    if (!cell) return;
    if (!item) {
      cell.innerHTML = '';
      return;
    }
    found += 1;
    const title = ((album.tracklist || [])[i] || {}).title || item.name || '';
    const src = (entry.match && entry.match.collection) || '';
    const hint = `30 s reinhören${src ? ` · Quelle: ${src}` : ''}`;
    cell.innerHTML = `<button class="pv" type="button" data-pos="${esc(pos)}" aria-pressed="false" aria-label="30 Sekunden reinhören: ${esc(title)}" title="${esc(hint)}"><span class="pv-ico" aria-hidden="true"></span></button>`;
  });
  if (note) note.hidden = found > 0;
  $('#dTracks').classList.toggle('has-pv', found > 0);
  const noneAtAll = !Object.keys(PV.byRelease || {}).length;
  if (note) {
    note.textContent = noneAtAll
      ? (IS_APP
        ? 'Für die Sammlung sind keine 30-Sekunden-Vorschauen enthalten.'
        : 'Für die Sammlung sind noch keine 30-Sekunden-Vorschauen geladen.')
      : 'Für dieses Release gibt es keine 30-Sekunden-Vorschau.';
  }
  const loadBtn = $('#dPvLoad');
  if (loadBtn) loadBtn.hidden = !(noneAtAll && !found && app.serverLocal);
  updatePreviewChip(album);
  syncPreviewUI();
}

/* ============================================================ Track-Metadaten, Tags */
function loadLocal() {
  try {
    app.trackmeta = JSON.parse(localStorage.getItem(KEY_TRACKMETA) || '{}') || {};
  } catch (err) { app.trackmeta = {}; }
  try {
    app.tags = JSON.parse(localStorage.getItem(KEY_TAGS) || '{}') || {};
  } catch (err) { app.tags = {}; }
  try {
    const o = JSON.parse(localStorage.getItem(KEY_SETOPTS) || 'null');
    if (o && typeof o === 'object') app.setopts = { target: Number(o.target) || 60 };
  } catch (err) { /* Standard */ }
}

let metaTimer = 0;
function saveLocal() {
  clearTimeout(metaTimer);
  metaTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY_TRACKMETA, JSON.stringify(app.trackmeta));
      localStorage.setItem(KEY_TAGS, JSON.stringify(app.tags));
      localStorage.setItem(KEY_SETOPTS, JSON.stringify(app.setopts));
    } catch (err) { console.warn('Metadaten konnten nicht gespeichert werden', err); }
  }, 150);
}

function trackKey(album, idx) {
  return `${album.release_id}:${idx}`;
}

function getTrackMeta(album, idx) {
  return app.trackmeta[trackKey(album, idx)] || null;
}

function setTrackMeta(album, idx, patch) {
  const k = trackKey(album, idx);
  const meta = Object.assign({}, app.trackmeta[k] || {}, patch);
  if (patch.bpm !== undefined && patch.bpm !== '' && patch.bpm != null) {
    meta.bpm = Math.max(20, Math.min(300, Math.round(Number(patch.bpm) || 0))) || '';
  }
  Object.keys(meta).forEach((f) => {
    if (meta[f] === '' || meta[f] == null || (f === 'bpm' && !Number(meta[f]))) delete meta[f];
  });
  if (Object.keys(meta).length) app.trackmeta[k] = meta;
  else delete app.trackmeta[k];
  saveLocal();
}

/* --- Dauer --- */
function parseDuration(value) {
  const m = /^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/.exec(String(value || '').trim());
  if (!m) return 0;
  return m[3] !== undefined
    ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
    : Number(m[1]) * 60 + Number(m[2]);
}

function fmtDur(sec) {
  if (!sec) return '—';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    : `${m}:${String(rest).padStart(2, '0')}`;
}

function trackDuration(album, idx) {
  const t = album && album.tracklist ? album.tracklist[idx] : null;
  return t ? parseDuration(t.duration) : 0;
}

function albumDuration(album) {
  return (album && album.tracklist ? album.tracklist : []).reduce((sum, t) => sum + parseDuration(t.duration), 0);
}

function itemDuration(item) {
  const album = albumByKey(item.iid);
  if (!album) return 0;
  return item.track != null ? trackDuration(album, item.track) : albumDuration(album);
}

/* --- Camelot / BPM --- */
function camelot(key) {
  const m = /^(\d{1,2})\s*([AB])$/i.exec(String(key || '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 1 || n > 12) return null;
  return { n, l: m[2].toUpperCase() };
}

function normKey(raw) {
  const c = camelot(raw);
  return c ? `${c.n}${c.l}` : String(raw || '').trim().toUpperCase().slice(0, 4);
}

function keyScore(a, b) {
  const A = camelot(a);
  const B = camelot(b);
  if (!A || !B) return 0;
  if (A.n === B.n && A.l === B.l) return 3;
  const diff = Math.min(Math.abs(A.n - B.n), 12 - Math.abs(A.n - B.n));
  if (diff === 1 && A.l === B.l) return 2.5;
  if (diff === 0) return 2;
  if (diff === 2 && A.l === B.l) return 0.8;
  return 0;
}

function bpmScore(a, b) {
  if (!a || !b) return 0;
  const diff = Math.abs(a - b);
  if (diff <= 3) return 2;
  if (diff <= 6) return 1.2;
  if (diff <= 10) return 0.5;
  return 0;
}

function albumBpm(album) {
  if (!album) return 0;
  const vals = album.tracklist
    .map((_, i) => getTrackMeta(album, i))
    .filter((m) => m && Number(m.bpm))
    .map((m) => Number(m.bpm));
  if (!vals.length) return 0;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

function albumKey(album) {
  if (!album) return '';
  const counts = new Map();
  album.tracklist.forEach((_, i) => {
    const m = getTrackMeta(album, i);
    if (m && m.key) counts.set(m.key, (counts.get(m.key) || 0) + 1);
  });
  const best = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : '';
}

function albumEnergy(album) {
  if (!album) return 0;
  const vals = album.tracklist
    .map((_, i) => getTrackMeta(album, i))
    .filter((m) => m && m.energy)
    .map((m) => Number(m.energy));
  if (!vals.length) return 0;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function itemEnergy(item) {
  const album = albumByKey(item.iid);
  if (!album) return 0;
  if (item.track != null) {
    const m = getTrackMeta(album, item.track);
    return m && m.energy ? Number(m.energy) : 0;
  }
  return albumEnergy(album);
}

function itemLabel(item) {
  const album = albumByKey(item.iid);
  if (!album) return '';
  if (item.track != null && album.tracklist[item.track]) {
    const t = album.tracklist[item.track];
    return `${t.position ? t.position + ' · ' : ''}${t.title}`;
  }
  return '';
}

function itemBpmKey(item) {
  const album = albumByKey(item.iid);
  if (!album) return '';
  if (item.track != null) {
    const m = getTrackMeta(album, item.track);
    if (m) return [m.key, m.bpm ? `${m.bpm} BPM` : ''].filter(Boolean).join(' · ');
    return '';
  }
  return [albumKey(album), albumBpm(album) ? `Ø ${albumBpm(album)} BPM` : ''].filter(Boolean).join(' · ');
}

/* --- Tags --- */
function tagsOf(album) {
  return (album && app.tags[album.key]) || [];
}

function allTags() {
  const counts = new Map();
  Object.values(app.tags).forEach((list) => (list || []).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1)));
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));
}

function toggleTag(album, tag) {
  const clean = String(tag || '').trim().slice(0, 24);
  if (!clean) return;
  const list = new Set(tagsOf(album));
  if (list.has(clean)) list.delete(clean);
  else list.add(clean);
  if (list.size) app.tags[album.key] = Array.from(list).sort((a, b) => collator.compare(a, b));
  else delete app.tags[album.key];
  saveLocal();
  renderTags();
  buildFacets();
  renderFilterPanel(true);
}

function renderTags() {
  const album = app.detailAlbum;
  const wrap = $('#dTags');
  if (!album) { wrap.innerHTML = ''; return; }
  const tags = tagsOf(album);
  wrap.innerHTML = tags.map((t) => `<button class="tag" type="button" data-tag="${esc(t)}" title="Tag entfernen">${esc(t)} <span aria-hidden="true">×</span></button>`).join('');
  $('#tagOptions').innerHTML = allTags().map(([t]) => `<option value="${esc(t)}"></option>`).join('');
}

function renderSuggestions() {
  const album = app.detailAlbum;
  const box = $('#dSuggest');
  if (!album) { box.hidden = true; return; }
  const styles = new Set(album.styles);
  const key = albumKey(album);
  const bpm = albumBpm(album);
  const scored = app.albums
    .filter((a) => a.key !== album.key)
    .map((a) => {
      let score = keyScore(key, albumKey(a)) + bpmScore(bpm, albumBpm(a));
      score += a.styles.filter((s) => styles.has(s)).length * 1.2;
      if (a.label && a.label === album.label) score += 0.8;
      if (a.year && album.year) score += Math.max(0, 1 - Math.abs(a.year - album.year) / 20) * 0.6;
      return { a, score };
    })
    .filter((x) => x.score >= 1.6)
    .sort((x, y) => y.score - x.score)
    .slice(0, 6);

  if (!scored.length) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<h3>Passt dazu</h3><div class="chips">${scored.map(({ a }) => {
    const bk = albumKey(a);
    const bp = albumBpm(a);
    const meta = [bk, bp ? `${bp}` : ''].filter(Boolean).join(' · ');
    return `<button class="chip" type="button" data-key="${esc(a.key)}" title="${esc(a.artist + ' – ' + a.title)}">${esc(a.title)}<em>${esc(a.artist)}${meta ? ' · ' + esc(meta) : ''}</em></button>`;
  }).join('')}</div>`;
}


/* ============================================================ Setlisten */
function newSet(name) {
  return { id: 'sl_' + Math.random().toString(36).slice(2, 9), name: name || 'Neue Setliste', items: [] };
}

function activeSetlist() {
  return app.sets.find((s) => s.id === app.activeSet) || null;
}

/* Name einer Setliste inline abfragen (statt eines System-Dialogs) */
const setNameState = { mode: '', back: null };

function openSetName(mode) {
  const row = $('#setNameRow');
  const input = $('#setNameInput');
  const ok = $('#setNameOk');
  if (!row || !input || !ok) return;
  closeSetDelete(false);
  const set = activeSetlist();
  setNameState.mode = mode;
  setNameState.back = document.activeElement instanceof Element ? document.activeElement : null;
  row.hidden = false;
  input.value = mode === 'rename' && set ? set.name : `Set ${app.sets.length + 1}`;
  input.setAttribute('aria-label', mode === 'rename' ? 'Neuer Name der Setliste' : 'Name der neuen Setliste');
  ok.textContent = mode === 'rename' ? 'Umbenennen' : 'Anlegen';
  input.focus({ preventScroll: true });
  input.select();
}

function closeSetName(refocus) {
  const row = $('#setNameRow');
  if (!row || row.hidden) return;
  row.hidden = true;
  setNameState.mode = '';
  if (refocus) focusBack(setNameState.back || $('#setNew'));
  setNameState.back = null;
}

function commitSetName() {
  const input = $('#setNameInput');
  const mode = setNameState.mode;
  if (!mode || !input) return;
  const value = input.value.trim();
  if (!value) {
    input.focus({ preventScroll: true });
    return;
  }
  if (mode === 'new') {
    const set = newSet(value);
    app.sets.push(set);
    app.activeSet = set.id;
    toast('Setliste angelegt');
  } else {
    const set = activeSetlist();
    if (set) set.name = value;
  }
  saveSets();
  saveUI();
  closeSetName(true);
  renderSetItems();
  updateStar();
}

/* Loeschen im Panel bestaetigen statt per System-Dialog */
function openSetDelete() {
  const set = activeSetlist();
  const row = $('#setDelRow');
  const text = $('#setDelText');
  if (!set || !row || !text) return;
  closeSetName(false);
  setNameState.back = document.activeElement instanceof Element ? document.activeElement : null;
  const n = set.items.length;
  text.textContent = `„${set.name}“ mit ${n} ${n === 1 ? 'Eintrag' : 'Einträgen'} löschen?`;
  row.hidden = false;
  $('#setDelCancel').focus({ preventScroll: true });
}

function closeSetDelete(refocus) {
  const row = $('#setDelRow');
  if (!row || row.hidden) return;
  row.hidden = true;
  if (refocus) focusBack(setNameState.back || $('#setDelete'));
  setNameState.back = null;
}

function commitSetDelete() {
  const set = activeSetlist();
  closeSetDelete(false);
  if (!set) return;
  app.sets = app.sets.filter((s) => s.id !== set.id);
  if (!app.sets.length) app.sets = [newSet('Meine Auswahl')];
  app.activeSet = app.sets[0].id;
  saveSets();
  saveUI();
  renderSetItems();
  updateStar();
  toast('Setliste gelöscht');
  focusBack($('#setSelect'));
}

function loadSets(persist) {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY_SETS) || 'null');
    if (raw && Array.isArray(raw.lists) && raw.lists.length) {
      app.sets = raw.lists.filter((s) => s && Array.isArray(s.items)).map((s) => ({
        id: s.id || 'sl_' + Math.random().toString(36).slice(2, 9),
        name: s.name || 'Setliste',
        items: s.items.filter((i) => i && i.iid != null).map((i) => ({
          iid: String(i.iid),
          note: i.note || '',
          track: i.track === null || i.track === undefined || i.track === '' ? null : Number(i.track),
        })),
      }));
      app.activeSet = raw.active || app.sets[0].id;
    }
  } catch (err) {
    console.warn('Setlisten konnten nicht gelesen werden', err);
  }
  if (!app.sets.length) {
    app.sets = [newSet('Meine Auswahl')];
    app.activeSet = app.sets[0].id;
  }
  if (!app.sets.some((s) => s.id === app.activeSet)) app.activeSet = app.sets[0].id;
  if (persist !== false) saveSets();
}

let saveTimer = 0;
function saveSets() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY_SETS, JSON.stringify({ active: app.activeSet, lists: app.sets }));
    } catch (err) {
      console.warn('Setlisten konnten nicht gespeichert werden', err);
    }
  }, 120);
}

function validateSetlists() {
  /* Verwaiste Einträge (Album nicht mehr in der Sammlung) bleiben sichtbar
     und werden in der Liste als "Nicht in der Sammlung" gekennzeichnet. */
}

function albumByKey(key) {
  return app.albums.find((a) => a.key === String(key)) || null;
}

function toggleInSet(album) {
  if (!album) return;
  let set = activeSetlist();
  if (!set) {
    set = newSet('Meine Auswahl');
    app.sets.push(set);
    app.activeSet = set.id;
  }
  const idx = set.items.findIndex((i) => i.iid === album.key);
  if (idx >= 0) {
    set.items.splice(idx, 1);
    toast(`„${album.title}“ entfernt`);
  } else {
    set.items.push({ iid: album.key, note: '' });
    toast(`„${album.title}“ zur Setliste hinzugefügt`);
  }
  saveSets();
  updateStar();
  if (app.mode === 'grid') {
    app.gridDirty = true;
    renderGrid();
  }
  if (!$('#setPanel').hidden) renderSetItems();
}

function renderSetSelect() {
  const sel = $('#setSelect');
  sel.innerHTML = app.sets.map((s) => `<option value="${s.id}"${s.id === app.activeSet ? ' selected' : ''}>${esc(s.name)} (${s.items.length})</option>`).join('');
}

function renderSetItems() {
  renderSetSelect();
  const set = activeSetlist();
  const list = $('#setItems');
  const stat = $('#setStats');
  const target = $('#setTarget');
  if (target && document.activeElement !== target) target.value = String(app.setopts.target || '');

  if (!set) {
    list.innerHTML = '';
    stat.textContent = 'Keine Setliste';
    $('#setEnergy').innerHTML = '';
    return;
  }

  const total = set.items.length;
  const durations = set.items.map(itemDuration);
  const sum = durations.reduce((a, b) => a + b, 0);
  const missing = durations.filter((d) => !d).length;
  const bpms = set.items
    .map((item) => {
      const a = albumByKey(item.iid);
      if (!a) return 0;
      if (item.track != null) return Number((getTrackMeta(a, item.track) || {}).bpm) || 0;
      return albumBpm(a);
    })
    .filter(Boolean);
  const avgBpm = bpms.length ? Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length) : 0;
  const targetSec = (Number(app.setopts.target) || 0) * 60;

  const parts = [`${total} ${total === 1 ? 'Track' : 'Einträge'}`];
  if (sum) parts.push(fmtDur(sum));
  if (missing) parts.push(`${missing} ohne Länge`);
  if (bpms.length) parts.push(bpms.length > 1 ? `Ø ${avgBpm} BPM` : `${avgBpm} BPM`);
  if (targetSec && sum) {
    const diff = targetSec - sum;
    parts.push(diff >= 0 ? `${fmtDur(diff)} Luft` : `${fmtDur(-diff)} zu lang`);
  }
  stat.textContent = parts.join(' · ');

  renderEnergy();

  if (!total) {
    list.innerHTML = '<li class="setempty">Noch nichts gemerkt.<br>Über „☆ Setliste“ unter dem Cover oder in der Detailansicht hinzufügen.</li>';
    return;
  }

  list.innerHTML = set.items.map((item, i) => {
    const a = albumByKey(item.iid);
    const thumb = a && a.cover ? `<img src="${esc(a.cover)}" alt="" loading="lazy">` : (a ? esc(initials(a)) : '?');
    const name = a ? esc(a.title) : 'Nicht in der Sammlung';
    const dur = itemDuration(item);
    const extra = [a ? esc(a.artist) : String(item.iid), a && a.year ? a.year : '', dur ? fmtDur(dur) : '', itemBpmKey(item)]
      .filter(Boolean).join(' · ');
    const trackOpts = a
      ? a.tracklist.map((t, ti) => `<option value="${ti}"${item.track === ti ? ' selected' : ''}>${esc((t.position ? t.position + ' · ' : '') + t.title)}</option>`).join('')
      : '';
    const whole = a && albumDuration(a) ? ` · ${fmtDur(albumDuration(a))}` : '';
    const hasPv = a && (!previewsReady() || !!previewPosForItem(item, a));
    const play = hasPv
      ? `<button class="splay" type="button" data-idx="${i}" aria-pressed="false" aria-label="30 Sekunden reinhören: ${name}" title="30 s reinhören"><span class="pv-ico" aria-hidden="true"></span></button>`
      : '';
    return `<li class="sitem" draggable="true" data-idx="${i}">
      <span class="sthumb">${thumb}</span>
      <span class="sinfo">
        <span class="sname">${name}</span>
        <span class="ssub">${extra}</span>
        <select class="strack" data-idx="${i}" aria-label="Track für ${name}"><option value="">Ganzes Album${whole}</option>${trackOpts}</select>
        <input class="snote" data-idx="${i}" value="${esc(item.note || '')}" placeholder="BPM · Key · Track/Seite" aria-label="Notiz zu ${name}">
      </span>
      ${play}
      <button class="sremove" data-idx="${i}" aria-label="${name} entfernen">×</button>
    </li>`;
  }).join('');
  updateStar();
  renderSetSelect();
}

function renderEnergy() {
  const svg = $('#setEnergy');
  if (!svg) return;
  const items = (activeSetlist() || { items: [] }).items;
  const pts = [];
  items.forEach((item, i) => {
    const e = itemEnergy(item);
    if (e) pts.push({ i, e });
  });
  if (pts.length < 2) {
    svg.style.display = 'none';
    svg.innerHTML = '';
    return;
  }
  const n = Math.max(1, items.length - 1);
  const points = pts.map(({ i, e }) => `${((i / n) * 100).toFixed(1)},${(32 - ((e - 1) / 4) * 28).toFixed(1)}`).join(' ');
  svg.style.display = '';
  svg.innerHTML = `<polyline points="${points}" fill="none" stroke="rgba(255,214,140,.9)" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"></polyline>`;
}

function refreshSetPanel() {
  renderSetItems();
}

/* --- Drag & Drop --- */
let dragFrom = null;
function bindSetDnD() {
  const list = $('#setItems');
  list.addEventListener('dragstart', (e) => {
    const li = e.target.closest('.sitem');
    if (!li) return;
    dragFrom = Number(li.dataset.idx);
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', String(dragFrom)); } catch (err) { /* egal */ }
  });
  list.addEventListener('dragend', () => {
    $$('.sitem', list).forEach((li) => li.classList.remove('dragging', 'over'));
    dragFrom = null;
  });
  list.addEventListener('dragover', (e) => {
    const li = e.target.closest('.sitem');
    if (!li) return;
    e.preventDefault();
    $$('.sitem.over', list).forEach((x) => x.classList.remove('over'));
    li.classList.add('over');
  });
  list.addEventListener('drop', (e) => {
    const li = e.target.closest('.sitem');
    if (!li || dragFrom == null) return;
    e.preventDefault();
    const to = Number(li.dataset.idx);
    const set = activeSetlist();
    if (!set || to === dragFrom) return;
    const [moved] = set.items.splice(dragFrom, 1);
    set.items.splice(to, 0, moved);
    saveSets();
    renderSetItems();
  });
}

/* --- Export / Import --- */
function setAsText(set) {
  const lines = [];
  set.items.forEach((item, i) => {
    const a = albumByKey(item.iid);
    const head = a ? `${a.artist} – ${a.title}${a.year ? ` (${a.year})` : ''}` : `Unbekannt (${item.iid})`;
    const extra = a && a.label ? ` [${a.label}${a.catno ? ' ' + a.catno : ''}]` : '';
    const track = item.track != null && a ? ` → ${itemLabel(item)}${itemBpmKey(item) ? ` (${itemBpmKey(item)})` : ''}` : '';
    const note = item.note ? `  — ${item.note}` : '';
    lines.push(`${String(i + 1).padStart(2, ' ')}. ${head}${track}${extra}${note}`);
  });
  return `${set.name}\n${'='.repeat(set.name.length)}\n\n${lines.join('\n')}\n`;
}

function setAsCsv(set) {
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const rows = [['Nr', 'Artist', 'Titel', 'Track', 'Dauer', 'Jahr', 'Label', 'Katalognr.', 'BPM/Key', 'Notiz', 'Discogs']];
  set.items.forEach((item, i) => {
    const a = albumByKey(item.iid);
    const dur = itemDuration(item);
    rows.push([
      i + 1,
      a ? a.artist : '',
      a ? a.title : '',
      a && item.track != null ? itemLabel(item) : '',
      dur ? fmtDur(dur) : '',
      a ? a.year || '' : '',
      a ? a.label : '',
      a ? a.catno : '',
      itemBpmKey(item),
      item.note || '',
      a ? a.discogs_url : '',
    ]);
  });
  return '\ufeff' + rows.map((r) => r.map(q).join(';')).join('\r\n');
}

function exportPayload() {
  return {
    app: 'lp-bibliothek',
    version: 1,
    exported_at: new Date().toISOString(),
    lists: app.sets.map((s) => ({
      name: s.name,
      items: s.items.map((item) => {
        const a = albumByKey(item.iid);
        return {
          instance_id: a ? a.instance_id : item.iid,
          release_id: a ? a.release_id : null,
          artist: a ? a.artist : '',
          title: a ? a.title : '',
          year: a ? a.year : 0,
          note: item.note || '',
          track: item.track != null ? item.track : null,
          duration: itemDuration(item) || 0,
        };
      }),
    })),
  };
}

async function importPayload(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    toast('JSON konnte nicht gelesen werden');
    return;
  }
  const lists = Array.isArray(data) ? data : data.lists || (data.items ? [data] : []);
  if (!Array.isArray(lists) || !lists.length) {
    toast('Keine Setlisten in der Datei gefunden');
    return;
  }
  let added = 0;
  lists.forEach((raw) => {
    const set = newSet(raw.name || 'Import');
    (raw.items || []).forEach((it) => {
      const iid = it.instance_id != null ? String(it.instance_id) : it.release_id != null ? String(it.release_id) : null;
      let album = iid ? albumByKey(iid) : null;
      if (!album && it.release_id != null) album = app.albums.find((a) => String(a.release_id) === String(it.release_id)) || null;
      if (album) {
        set.items.push({ iid: album.key, note: it.note || '', track: Number.isInteger(it.track) ? it.track : null });
        added += 1;
      }
    });
    app.sets.push(set);
  });
  app.activeSet = app.sets[app.sets.length - 1].id;
  saveSets();
  refreshSetPanel();
  updateStar();
  toast(`${lists.length} Setliste(n) importiert · ${added} Alben zugeordnet`);
}

function printSetlist() {
  const set = activeSetlist();
  if (!set || !set.items.length) {
    toast('Setliste ist leer');
    return;
  }
  const rows = set.items.map((item, i) => {
    const a = albumByKey(item.iid);
    const track = item.track != null && a ? `<span class="pnote">${esc(itemLabel(item))}${itemBpmKey(item) ? ` · ${esc(itemBpmKey(item))}` : ''}</span>` : '';
    const note = item.note ? `<span class="pnote">${esc(item.note)}</span>` : '';
    return `<tr>
      <td class="num">${i + 1}</td>
      <td class="artist">${esc(a ? a.artist : '—')}</td>
      <td class="title">${esc(a ? a.title : 'Nicht in Sammlung')}${track}${note}</td>
      <td class="yr">${a && a.year ? a.year : ''}</td>
    </tr>`;
  }).join('');
  $('#printArea').innerHTML = `
    <h1>${esc(set.name)}</h1>
    <p class="pmeta">${set.items.length} Alben · erstellt ${new Date().toLocaleDateString('de-DE')} · LP-Bibliothek</p>
    <table><thead><tr><th></th><th>Artist</th><th>Titel</th><th>Jahr</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="pfoot">Notizen in Kursivspalte = BPM / Key / Track / Seite.</p>`;
  window.print();
}

/* ============================================================ Statistik */
const MONTHS_DE = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

function topEntries(map, n) {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]))
    .slice(0, n);
}

function bump(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

function barHTML(entries, fmt) {
  const max = Math.max(1, ...entries.map((e) => e[1]));
  return `<div class="bars">${entries.map(([k, v]) => `
    <div class="bar">
      <span class="bar-label" title="${esc(k)}">${esc(fmt ? fmt(k) : k)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${((v / max) * 100).toFixed(1)}%"></span></span>
      <span class="bar-val">${v}</span>
    </div>`).join('')}</div>`;
}

function computeStats() {
  const decades = new Map();
  const labels = new Map();
  const styles = new Map();
  const genres = new Map();
  const months = new Map();
  const byRelease = new Map();
  let tracks = 0;
  let noYear = 0;
  let noCover = 0;
  let minYear = Infinity;
  let maxYear = 0;
  let lastAdded = '';

  app.albums.forEach((a) => {
    tracks += a.tracklist.length;
    if (!a.year) noYear += 1;
    else { minYear = Math.min(minYear, a.year); maxYear = Math.max(maxYear, a.year); }
    if (!a.cover) noCover += 1;
    bump(decades, a.year ? Math.floor(a.year / 10) * 10 : 0);
    if (a.label) bump(labels, a.label);
    a.styles.forEach((s) => bump(styles, s));
    a.genres.forEach((g) => bump(genres, g));
    if (a.added) {
      bump(months, a.added.slice(0, 7));
      if (a.added > lastAdded) lastAdded = a.added;
    }
    const rid = String(a.release_id);
    if (!byRelease.has(rid)) byRelease.set(rid, []);
    byRelease.get(rid).push(a);
  });

  const dupes = Array.from(byRelease.values()).filter((g) => g.length > 1)
    .sort((a, b) => b.length - a.length);

  return {
    total: app.albums.length,
    tracks,
    labels: labels.size,
    genres: genres.size,
    minYear: minYear === Infinity ? 0 : minYear,
    maxYear,
    noYear,
    noCover,
    lastAdded,
    decades: Array.from(decades.entries()).sort((a, b) => (a[0] === 0 ? 1 : b[0] === 0 ? -1 : a[0] - b[0])),
    months: Array.from(months.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-12),
    topLabels: topEntries(labels, 10),
    topStyles: topEntries(styles, 10),
    topGenres: topEntries(genres, 7),
    dupes,
    years: app.albums.filter((a) => !a.year),
  };
}

function renderStats() {
  const s = computeStats();
  const monthLabel = (key) => {
    const [y, m] = key.split('-');
    return `${MONTHS_DE[Number(m) - 1]} ${y.slice(2)}`;
  };
  $('#statsSub').textContent = `${s.total} Alben · ${s.tracks.toLocaleString('de-DE')} Tracks · ${s.labels} Labels · Stand ${fmtDate(s.lastAdded)}`;

  const kpis = [
    [s.total, 'Alben'],
    [s.tracks.toLocaleString('de-DE'), 'Tracks'],
    [s.labels, 'Labels'],
    [s.genres, 'Genres'],
    [s.minYear && s.maxYear ? `${s.minYear}–${s.maxYear}` : '—', 'Erscheinungsjahre'],
    [s.noYear, 'ohne Jahr'],
    [s.dupes.length, 'Duplikate'],
    [s.noCover, 'ohne Cover'],
  ];

  const yearChips = s.years.length
    ? s.years.map((a) => `<button class="gap-item" type="button" data-key="${esc(a.key)}" title="${esc(a.artist + ' – ' + a.title)}">${esc(a.artist)} – ${esc(a.title)}</button>`).join('')
    : '<p class="stat-hint">Keine Lücken – bei allen Alben ist ein Jahr hinterlegt.</p>';

  const dupRows = s.dupes.length
    ? s.dupes.slice(0, 30).map((g) => `<div class="dup-row"><button type="button" data-key="${esc(g[0].key)}">${esc(g[0].artist)} – ${esc(g[0].title)}</button><span class="dup-count">${g.length}× im Regal</span></div>`).join('')
    : '<p class="stat-hint">Keine doppelten Releases gefunden.</p>';

  $('#statsBody').innerHTML = `
    <div class="kpis">${kpis.map(([v, l]) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`).join('')}</div>
    <div class="stat-grid">
      <section class="stat-sec">
        <h3>Nach Jahrzehnt</h3>
        ${barHTML(s.decades, (k) => (Number(k) ? `${k}er` : 'unbekannt'))}
      </section>
      <section class="stat-sec">
        <h3>Zugänge pro Monat</h3>
        ${barHTML(s.months, monthLabel)}
      </section>
      <section class="stat-sec">
        <h3>Top-Labels</h3>
        ${barHTML(s.topLabels)}
      </section>
      <section class="stat-sec">
        <h3>Top-Styles</h3>
        ${barHTML(s.topStyles)}
      </section>
      <section class="stat-sec stat-wide">
        <h3>Genres</h3>
        ${barHTML(s.topGenres)}
      </section>
      <section class="stat-sec stat-wide">
        <h3>Lücken: Alben ohne Jahr (${s.years.length})</h3>
        <div class="gap-list">${yearChips}</div>
      </section>
      <section class="stat-sec stat-wide">
        <h3>Duplikate (${s.dupes.length})</h3>
        ${dupRows}
      </section>
    </div>`;
}

function openStats() {
  renderStats();
  const el = $('#stats');
  el.hidden = false;
  document.body.style.overflow = 'hidden';
  $('#statsClose').focus({ preventScroll: true });
}

function closeStats() {
  if ($('#stats').hidden) return;
  const inside = $('#stats').contains(document.activeElement);
  $('#stats').hidden = true;
  if ($('#detail').hidden && !gig.open) document.body.style.overflow = '';
  if (inside) focusBack($('#menuBtn'));
  wakeIdle();
}

/* ============================================================ Gig-Modus */
const gig = { open: false, i: 0, lock: null, items: [], label: '', kind: 'set', returnFocus: null };

/* Der Gig-Modus braucht keine gefüllte Setliste mehr: er nimmt die aktive
   Setliste, sonst die gerade sichtbare Auswahl der Sammlung. */
function gigSource() {
  const set = activeSetlist();
  if (set && set.items.length) {
    return { items: set.items, label: `${set.name} · ${set.items.length} ${set.items.length === 1 ? 'Album' : 'Alben'}`, kind: 'set' };
  }
  const items = app.view.map((a) => ({ iid: a.key, track: null, note: '' }));
  return { items, label: `Sammlung · ${items.length} ${items.length === 1 ? 'Album' : 'Alben'}`, kind: 'view' };
}

function gigItems() {
  return gig.items;
}

function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !gig.lock) {
      navigator.wakeLock.request('screen').then((lock) => { gig.lock = lock; }).catch(() => {});
    }
  } catch (err) { /* nicht unterstützt */ }
}

function releaseWakeLock() {
  try { if (gig.lock) gig.lock.release(); } catch (err) { /* egal */ }
  gig.lock = null;
}

function openGig() {
  const src = gigSource();
  if (!src.items.length) {
    toast('Keine Alben für den Gig-Modus');
    return;
  }
  closePopovers();
  closeSetPanel();
  gig.returnFocus = document.activeElement instanceof Element ? document.activeElement : null;
  gig.items = src.items;
  gig.label = src.label;
  gig.kind = src.kind;
  /* Ohne Setliste startet der Gig bei dem Album, das gerade vorne steht */
  gig.i = gig.kind === 'set' ? 0 : Math.max(0, Math.min(src.items.length - 1, app.index));
  gig.open = true;
  $('#gig').hidden = false;
  document.body.classList.add('gig-open');
  document.body.style.overflow = 'hidden';
  renderGig();
  requestWakeLock();
  $('#gigNextBtn').focus({ preventScroll: true });
}

function closeGig() {
  if (!gig.open) return;
  gig.open = false;
  $('#gig').hidden = true;
  releaseWakeLock();
  if (app.detailAlbum === null || $('#detail').hidden) document.body.style.overflow = '';
  syncPreviewUI();
  focusBack(gig.returnFocus);
  gig.returnFocus = null;
  wakeIdle();
}

function gigMove(step) {
  const n = gigItems().length;
  if (!n) return;
  if (PV.current) stopPreview();
  gig.i = (gig.i + step + n) % n;
  renderGig();
}

function renderGig() {
  const items = gigItems();
  if (!items.length) return closeGig();
  if (gig.i >= items.length) gig.i = 0;
  const item = items[gig.i];
  const album = albumByKey(item.iid);
  const cover = $('#gigCover');
  const ph = $('#gigPh');

  if (album && album.cover) {
    cover.src = album.cover;
    cover.alt = `Cover von ${album.artist} – ${album.title}`;
    cover.hidden = false;
    ph.hidden = true;
    $('#gigBg').style.setProperty('--cover-bg', `url("${album.cover.replace(/"/g, '%22')}")`);
  } else {
    cover.removeAttribute('src');
    cover.hidden = true;
    ph.hidden = false;
    ph.textContent = album ? initials(album) : '?';
    ph.style.setProperty('--c1', album ? album.colors[0] : '#2c2c34');
    ph.style.setProperty('--c2', album ? (album.colors[1] || album.colors[0]) : '#18181d');
    $('#gigBg').style.removeProperty('--cover-bg');
  }

  $('#gigArtist').textContent = album ? album.artist : 'Nicht in der Sammlung';
  $('#gigTitle').textContent = album ? album.title : String(item.iid);
  const trackInfo = album && item.track != null ? itemLabel(item) : '';
  $('#gigMeta').textContent = album
    ? [album.year || 'Jahr unbekannt', album.label, album.format, trackInfo, itemBpmKey(item)].filter(Boolean).join('  ·  ')
    : '';
  const note = $('#gigNote');
  note.textContent = item.note || (gig.kind === 'set' ? 'Keine Notiz – im Setlisten-Panel ergänzen' : '');
  note.classList.toggle('is-empty', !item.note);
  $('#gigPos').textContent = `${gig.i + 1} / ${items.length}`;
  $('#gigSet').textContent = gig.label;
  const next = items[(gig.i + 1) % items.length];
  const nextAlbum = albumByKey(next ? next.iid : '');
  $('#gigNextLabel').textContent = nextAlbum ? `nächstes: ${nextAlbum.artist} – ${nextAlbum.title}` : '';

  const play = $('#gigPlay');
  if (play) {
    const pos = previewPosForItem(item, album);
    play.hidden = !(album && pos);
    play.classList.toggle('pv-live', false);
    play.setAttribute('aria-pressed', 'false');
  }
  syncPreviewUI();
}

/* ============================================================ Vollbild */
const fsIdle = { timer: 0 };

function fsUi(on) {
  document.body.classList.toggle('fs-mode', on);
  const btn = $('#fsBtn');
  const label = $('#fsLabel');
  if (btn) btn.setAttribute('aria-pressed', String(on));
  if (label) label.textContent = on ? 'Vollbild beenden' : 'Vollbild';
  if (!on) {
    document.body.classList.remove('fs-reveal', 'fs-idle');
    clearTimeout(fsIdle.timer);
  }
}

/* Kopfzeile in der Vollbildansicht kurz einblenden, dann wieder ausblenden */
function wakeFs() {
  if (!document.body.classList.contains('fs-mode')) return;
  document.body.classList.add('fs-reveal');
  document.body.classList.remove('fs-idle');
  clearTimeout(fsIdle.timer);
  fsIdle.timer = setTimeout(() => {
    document.body.classList.remove('fs-reveal');
    document.body.classList.add('fs-idle');
  }, 2600);
}

async function toggleFullscreen() {
  if (document.body.classList.contains('fs-fallback')) {
    document.body.classList.remove('fs-fallback');
    fsUi(false);
    return;
  }
  if (document.fullscreenElement) {
    try { await document.exitFullscreen(); } catch (err) { /* egal */ }
    return;
  }
  const el = document.documentElement;
  if (el.requestFullscreen) {
    try {
      await el.requestFullscreen({ navigationUI: 'hide' });
      return;
    } catch (err) { /* z. B. iOS: kein Vollbild fuer Seiten */ }
  }
  /* Rueckfallebene: Oberflaeche ausblenden, wenn der Browser kein Vollbild erlaubt */
  document.body.classList.add('fs-fallback');
  fsUi(true);
  wakeFs();
  toast('Vollbild nicht verfügbar – Oberfläche ausgeblendet');
}

document.addEventListener('fullscreenchange', () => {
  const on = !!(document.fullscreenElement || document.body.classList.contains('fs-fallback'));
  fsUi(on);
  if (on) wakeFs();
});

/* ============================================================ Idle: nur die Cover */
const idle = { timer: 0, ms: 9000 };

function idleAllowed() {
  return app.idle && app.mode === 'flow' && !gig.open && $('#detail').hidden && $('#stats').hidden
    && $('#gaps').hidden && $('#setPanel').hidden
    && $('#filterPanel').hidden && $('#sortPanel').hidden && $('#menuPanel').hidden
    && !PV.current;
}

function setIdle(on) {
  document.body.classList.toggle('flow-idle', !!on);
}

/* Jede Bewegung nimmt den Idle-Zustand zurueck und startet die Uhr neu. */
function wakeIdle() {
  if (document.body.classList.contains('flow-idle')) setIdle(false);
  clearTimeout(idle.timer);
  if (!app.idle) return;
  idle.timer = setTimeout(() => { if (idleAllowed()) setIdle(true); }, idle.ms);
}

/* Idle-Ansicht an/aus (☰-Menue), gilt dauerhaft fuer diesen Browser */
function applyIdleUi() {
  const btn = $('#idleBtn');
  if (btn) btn.setAttribute('aria-pressed', String(app.idle));
  const st = $('#idleState');
  if (st) st.textContent = app.idle ? 'An' : 'Aus';
}

function setIdleEnabled(on) {
  app.idle = !!on;
  clearTimeout(idle.timer);
  if (!app.idle) setIdle(false);
  applyIdleUi();
  saveUI();
  if (app.idle) wakeIdle();
  toast(app.idle ? 'Idle-Ansicht an' : 'Idle-Ansicht aus');
}

/* ============================================================ Deep-Links */
function setHash(album) {
  const h = `#release/${album.release_id}`;
  if (location.hash !== h) history.replaceState(null, '', `${location.pathname}${location.search}${h}`);
}

function clearHash() {
  if (location.hash) history.replaceState(null, '', `${location.pathname}${location.search}`);
}

function focusAlbum(album) {
  const pos = app.view.findIndex((a) => a.key === album.key);
  if (pos >= 0) {
    app.index = pos;
    resetFlow();
    renderFlow();
    updateNowPlaying();
  }
  updateGlow(album);
  saveUI();
}

function applyHash() {
  const m = location.hash.match(/^#release\/(\d+)/);
  if (!m) {
    if (!$('#detail').hidden) closeDetail();
    return;
  }
  const album = app.albums.find((a) => String(a.release_id) === m[1]);
  if (!album) return;
  focusAlbum(album);
  openDetail(album, { fromHash: true });
  if (app.mode === 'grid') {
    app.gridDirty = true;
    renderGrid();
  }
}


/* ============================================================ UI-Zustand */
function saveUI() {
  try {
    const album = app.view[app.index];
    localStorage.setItem(KEY_UI, JSON.stringify({
      query: app.query,
      sort: app.sort,
      filters: app.filters,
      mode: app.mode,
      activeSet: app.activeSet,
      idle: app.idle,
      current: album ? album.key : null,
    }));
  } catch (err) { /* Speicher voll/gesperrt */ }
}

function restoreUI() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY_UI) || 'null');
    if (!raw) return;
    if (typeof raw.query === 'string') app.query = raw.query;
    if (raw.sort && raw.sort.key) app.sort = { key: raw.sort.key, dir: raw.sort.dir === 'asc' ? 'asc' : 'desc' };
    if (raw.filters) {
      Object.keys(app.filters).forEach((k) => {
        if (Array.isArray(raw.filters[k])) app.filters[k] = raw.filters[k].map(String);
      });
      // Altbestand: Jahrzehnte wurden frueher als "1980er" gespeichert
      app.filters.decade = app.filters.decade.map((v) => v.replace(/er$/, ''));
    }
    if (raw.mode === 'grid' || raw.mode === 'glass') app.mode = raw.mode;
    if (raw.activeSet) app.activeSet = raw.activeSet;
    if (raw.idle === false) app.idle = false;
    app.restoreCurrent = raw.current || null;
  } catch (err) { /* ignorieren */ }
}

/* ============================================================ Tabs abgleichen */
/* Setlisten, Track-Metadaten und Tags liegen im localStorage. Schreibt ein
   zweiter Tab etwas, kommt hier ein storage-Event an – dann lesen wir neu. */
function detailBusy() {
  const a = document.activeElement;
  return !!(a && ((!$('#detail').hidden && $('#detail').contains(a)) || $('#setPanel').contains(a)));
}

function onStorageSync(e) {
  if (!e.key) return;
  if (e.key === KEY_SETS) {
    loadSets(false);
    renderSetSelect();
    if (!detailBusy()) {
      if (!$('#setPanel').hidden) renderSetItems();
      updateStar();
      if (gig.open) renderGig();
    }
    return;
  }
  if (e.key === KEY_TRACKMETA || e.key === KEY_TAGS || e.key === KEY_SETOPTS) {
    loadLocal();
    if (detailBusy()) return;
    if (app.detailAlbum && !$('#detail').hidden) {
      renderFacts(app.detailAlbum);
      renderTracklist(app.detailAlbum);
      renderTags();
      renderSuggestions();
    }
    if (!$('#setPanel').hidden) renderSetItems();
  }
}

/* ============================================================ Events */
function bindEvents() {
  /* Navigation */
  $('#prevBtn').addEventListener('click', () => stepFlow(-1));
  $('#nextBtn').addEventListener('click', () => stepFlow(1));
  $('#dockPrev').addEventListener('click', () => setIndex(app.index - 1));
  $('#dockNext').addEventListener('click', () => setIndex(app.index + 1));
  $('#slider').addEventListener('input', (e) => setIndex(Number(e.target.value)));
  $('#detailBtn').addEventListener('click', () => openDetail(app.view[app.index]));
  $('#starBtn').addEventListener('click', () => toggleInSet(app.view[app.index]));
  $('#dStar').addEventListener('click', () => {
    if (app.detailAlbum) {
      toggleInSet(app.detailAlbum);
      updateStar();
    }
  });
  $('#detailClose').addEventListener('click', closeDetail);
  $('#detail').addEventListener('click', (e) => {
    if (e.target.id === 'detail') closeDetail();
  });
  $('#dTriviaMore').addEventListener('click', toggleTrivia);

  /* Vorschau */
  $('#playBtn').addEventListener('click', () => toggleAlbumPreview(app.view[app.index]));
  $('#dPlay').addEventListener('click', () => toggleAlbumPreview(app.detailAlbum));
  $('#dockPlay').addEventListener('click', () => toggleAlbumPreview(app.view[app.index]));
  $('#dTracks').addEventListener('click', (e) => {
    const btn = e.target.closest('.pv');
    if (!btn || !app.detailAlbum) return;
    togglePreview(app.detailAlbum, btn.dataset.pos);
  });
  $('#pvToggle').addEventListener('click', () => {
    if (PV.current && PV.current.album) togglePreview(PV.current.album, PV.current.pos);
  });
  $('#pvClose').addEventListener('click', () => stopPreview());
  $('#pvQueueBtn').addEventListener('click', togglePvQueue);

  /* Track-Metadaten (BPM / Key / Energie) */
  $('#dTracks').addEventListener('input', (e) => {
    const el = e.target;
    if (!(el instanceof Element) || !app.detailAlbum) return;
    const idx = Number(el.dataset.idx);
    if (el.classList.contains('t-bpm')) setTrackMeta(app.detailAlbum, idx, { bpm: el.value === '' ? '' : Number(el.value) });
    else if (el.classList.contains('t-key')) setTrackMeta(app.detailAlbum, idx, { key: normKey(el.value) });
  });
  $('#dTracks').addEventListener('change', (e) => {
    const el = e.target;
    if (!(el instanceof Element) || !app.detailAlbum) return;
    const idx = Number(el.dataset.idx);
    if (el.classList.contains('t-energy')) setTrackMeta(app.detailAlbum, idx, { energy: el.value ? Number(el.value) : '' });
    if (el.classList.contains('t-key')) el.value = normKey(el.value);
    if (el.classList.contains('t-bpm') || el.classList.contains('t-key') || el.classList.contains('t-energy')) {
      renderFacts(app.detailAlbum);
      renderSuggestions();
      if (!$('#setPanel').hidden) renderSetItems();
    }
  });

  /* Tags */
  $('#dTags').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-tag]');
    if (!chip || !app.detailAlbum) return;
    toggleTag(app.detailAlbum, chip.dataset.tag);
  });
  $('#dTagInput').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const value = e.target.value.trim();
    if (!value || !app.detailAlbum) return;
    toggleTag(app.detailAlbum, value);
    e.target.value = '';
  });

  /* Übergangsvorschläge */
  $('#dSuggest').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-key]');
    if (!chip) return;
    const album = albumByKey(chip.dataset.key);
    if (!album) return;
    focusAlbum(album);
    openDetail(album);
  });

  /* Zufallsalbum */
  $('#randomBtn').addEventListener('click', randomAlbum);

  /* Statistik */
  $('#statsBtn').addEventListener('click', () => { closePopovers(); openStats(); });
  $('#statsClose').addEventListener('click', closeStats);
  $('#stats').addEventListener('click', (e) => {
    if (e.target.id === 'stats') closeStats();
  });
  $('#statsBody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-key]');
    if (!btn) return;
    const album = albumByKey(btn.dataset.key);
    if (!album) return;
    closeStats();
    focusAlbum(album);
    openDetail(album);
  });

  /* Gig-Modus */
  $('#gigBtn').addEventListener('click', openGig);
  $('#gigMenuBtn').addEventListener('click', openGig);
  $('#gigPlay').addEventListener('click', () => {
    const item = gig.open ? gig.items[gig.i] : null;
    playItemPreview(item, item ? albumByKey(item.iid) : null);
  });
  $('#gigClose').addEventListener('click', closeGig);
  $('#gigPrev').addEventListener('click', () => gigMove(-1));
  $('#gigNextBtn').addEventListener('click', () => gigMove(1));
  let gigTouchX = 0;
  let gigTouchY = 0;
  $('#gig').addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    gigTouchX = e.touches[0].clientX;
    gigTouchY = e.touches[0].clientY;
  }, { passive: true });
  $('#gig').addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - gigTouchX;
    const dy = t.clientY - gigTouchY;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) gigMove(dx < 0 ? 1 : -1);
  }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (gig.open && document.visibilityState === 'visible') requestWakeLock();
  });

  /* Deep-Links */
  window.addEventListener('hashchange', applyHash);

  /* Tastatur */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (gig.open) return closeGig();
      if (!$('#stats').hidden) return closeStats();
      if (!$('#gaps').hidden) return closeGaps();
      if (!$('#detail').hidden) return closeDetail();
      if (!$('#setPanel').hidden) return closeSetPanel();
      if (!$('#filterPanel').hidden || !$('#sortPanel').hidden || !$('#menuPanel').hidden) return closePopovers();
      if (document.body.classList.contains('fs-fallback') && document.body.classList.contains('fs-mode')) return toggleFullscreen();
      return;
    }
    if (gig.open) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        return gigMove(1);
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        return gigMove(-1);
      }
      return;
    }
    const t = e.target;
    if (t instanceof Element && t.matches('input, textarea, select, [contenteditable="true"]')) return;
    if ((e.key === 'p' || e.key === 'P') && !$('#detail').hidden) {
      e.preventDefault();
      return toggleAlbumPreview(app.detailAlbum);
    }
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      return toggleFullscreen();
    }
    if ((e.key === 'g' || e.key === 'G') && $('#detail').hidden && $('#stats').hidden) {
      e.preventDefault();
      return openGig();
    }
    if (!$('#detail').hidden || !$('#stats').hidden) return;
    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault(); stepFlow(-1); break;
      case 'ArrowRight':
        e.preventDefault(); stepFlow(1); break;
      case 'ArrowUp':
        e.preventDefault(); stepFlow(-1); break;
      case 'ArrowDown':
        e.preventDefault(); stepFlow(1); break;
      case 'PageUp':
        e.preventDefault(); stepFlow(-10); break;
      case 'PageDown':
        e.preventDefault(); stepFlow(10); break;
      case 'Home':
        e.preventDefault(); stepFlow(-flowBase()); break;
      case 'End':
        e.preventDefault(); stepFlow(app.view.length - 1 - flowBase()); break;
      case 'r':
      case 'R':
        e.preventDefault(); randomAlbum(); break;
      case 'p':
      case 'P':
        e.preventDefault(); toggleAlbumPreview(app.detailAlbum || app.view[app.index]); break;
      case 's':
      case 'S':
        e.preventDefault();
        if ($('#setPanel').hidden) openSetPanel(); else closeSetPanel();
        break;
      default: break;
    }
  });

  /* Mausrad */
  let wheelAcc = 0;
  let wheelLock = 0;
  $('#stage').addEventListener('wheel', (e) => {
    if ($('#detail').hidden === false) return;
    e.preventDefault();
    const now = Date.now();
    if (now < wheelLock) return;
    wheelAcc += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(wheelAcc) > 55) {
      stepFlow(wheelAcc > 0 ? 1 : -1);
      wheelAcc = 0;
      wheelLock = now + 260;
    }
  }, { passive: false });

  /* Cover-Flow: Ziehen mit Zeiger/Finger (live mitlaufend) + Neigung zum Zeiger */
  const flow = $('#flow');
  flow.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!$('#detail').hidden || gig.open) return;
    /* Laeuft gerade ein Tastenwechsel, bricht das Ziehen ihn ab und uebernimmt
       die Stellung, die man sieht. */
    if (flowAnim.raf) {
      const at = Math.max(0, Math.min(app.view.length - 1, Math.round(flowAnim.center)));
      stopFlowAnim();
      setIndex(at);
    }
    flowDrag.active = true;
    flowDrag.id = e.pointerId;
    flowDrag.x0 = e.clientX;
    flowDrag.y0 = e.clientY;
    flowDrag.dx = 0;
    flowDrag.frac = 0;
    flowDrag.moved = false;
  });
  window.addEventListener('pointermove', (e) => {
    /* Vollbild: Kopfzeile bei Bewegung kurz zeigen */
    if (document.body.classList.contains('fs-mode') && !document.body.classList.contains('fs-reveal')) wakeFs();

    /* Neigung: die vordere Karte folgt leicht dem Zeiger */
    if (app.mode === 'flow' && $('#detail').hidden && !gig.open && !flowDrag.active) {
      const card = app.cards.get(app.index);
      if (card) {
        const r = flow.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (inside) {
          const nx = ((e.clientX - r.left) / r.width - 0.5) * 2;
          const ny = ((e.clientY - r.top) / r.height - 0.5) * 2;
          card.style.setProperty('--tilt-y', (nx * 4.5).toFixed(2) + 'deg');
          card.style.setProperty('--tilt-x', (-ny * 3.2).toFixed(2) + 'deg');
        } else {
          card.style.setProperty('--tilt-y', '0deg');
          card.style.setProperty('--tilt-x', '0deg');
        }
      }
    }

    if (!flowDrag.active || e.pointerId !== flowDrag.id) return;
    const dx = e.clientX - flowDrag.x0;
    const dy = e.clientY - flowDrag.y0;
    if (!flowDrag.moved) {
      if (Math.abs(dx) < 5) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.5) return;   // senkrechte Geste: nichts tun
      flowDrag.moved = true;
      flow.classList.add('flow-drag');
      const card = app.cards.get(app.index);
      if (card) {
        card.style.setProperty('--tilt-y', '0deg');
        card.style.setProperty('--tilt-x', '0deg');
      }
    }
    flowDrag.dx = dx;
    /* Der Flow dreht sich mit: dx in Alben umrechnen und die Karten bei
       krummen Positionen neu setzen. Das Minus dreht das Vorzeichen um, damit
       die Cover dem Zeiger folgen (links ziehen = naechstes Cover kommt von rechts).
       Am Rand gibt es Widerstand (Gummiband). */
    const step = Math.max(120, app.cw * 0.6);
    let frac = -dx / step;
    if ((frac > 0 && app.index >= app.view.length - 1) || (frac < 0 && app.index <= 0)) frac *= 0.3;
    frac = Math.max(-1, Math.min(1, frac));
    flowDrag.frac = frac;
    dragFlowTo(frac);
  });
  const endFlowDrag = () => {
    if (!flowDrag.active) return;
    flowDrag.active = false;
    flowDrag.id = null;
    flow.classList.remove('flow-drag');
    const frac = flowDrag.frac || 0;
    flowDrag.dx = 0;
    flowDrag.frac = 0;
    if (!flowDrag.moved) return;
    flowDrag.moved = false;
    flowDrag.suppress = true;
    setTimeout(() => { flowDrag.suppress = false; }, 120);
    if (Math.abs(frac) > 0.2) setIndex(app.index + (frac > 0 ? 1 : -1));
    else renderFlow();    // zurueckfedern
  };
  window.addEventListener('pointerup', endFlowDrag);
  window.addEventListener('pointercancel', endFlowDrag);
  flow.addEventListener('pointerleave', () => {
    const card = app.cards.get(app.index);
    if (card && !flowDrag.active) {
      card.style.setProperty('--tilt-y', '0deg');
      card.style.setProperty('--tilt-x', '0deg');
    }
  });

  /* Zweiter Tab: Aenderungen an Setlisten, Notizen und Tags uebernehmen */
  window.addEventListener('storage', onStorageSync);

  /* Idle-Uhr: jede Aktivitaet holt Kopfzeile und Text zurueck, danach bleibt nur das Cover */
  ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart', 'scroll', 'focusin'].forEach((ev) => {
    window.addEventListener(ev, wakeIdle, { passive: true });
  });

  /* Suche */
  let searchTimer = 0;
  $('#search').addEventListener('input', (e) => {
    app.query = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      applyFilter();
      app.index = 0;
      resetFlow();
      renderAll();
      saveUI();
    }, 140);
  });
  $('#search').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.target.value = '';
      app.query = '';
      applyFilter();
      app.index = 0;
      resetFlow();
      renderAll();
      saveUI();
      e.target.blur();
    }
  });

  /* Panels */
  $('#filterBtn').addEventListener('click', () => togglePopover('filterPanel'));
  $('#sortBtn').addEventListener('click', () => togglePopover('sortPanel'));
  $('#menuBtn').addEventListener('click', () => togglePopover('menuPanel'));
  $('#fsBtn').addEventListener('click', () => { closePopovers(); toggleFullscreen(); });
  $('#idleBtn').addEventListener('click', () => setIdleEnabled(!app.idle));
  $('.viewswitch').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (b) setMode(b.dataset.mode);
  });
  $('#setBtn').addEventListener('click', () => {
    if ($('#setPanel').hidden) openSetPanel();
    else closeSetPanel();
  });
  $('#setClose').addEventListener('click', closeSetPanel);

  document.addEventListener('click', (e) => {
    // Nach einem Re-Render ist das Klickziel nicht mehr im Dokument; dann
    // nichts schliessen (sonst klappt das Filterpanel nach jedem Chip zu).
    if (e.target instanceof Element && !e.target.isConnected) return;
    if (!$('#filterPanel').hidden && !$('#filterPanel').contains(e.target) && !$('#filterBtn').contains(e.target)) $('#filterPanel').hidden = true;
    if (!$('#sortPanel').hidden && !$('#sortPanel').contains(e.target) && !$('#sortBtn').contains(e.target)) $('#sortPanel').hidden = true;
    if (!$('#menuPanel').hidden && !$('#menuPanel').contains(e.target) && !$('#menuBtn').contains(e.target)) $('#menuPanel').hidden = true;
    renderCount();
  });

  $('#filterBody').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const group = chip.dataset.group;
    const value = chip.dataset.value;
    const arr = app.filters[group];
    const i = arr.indexOf(value);
    if (i >= 0) arr.splice(i, 1);
    else arr.push(value);
    chip.setAttribute('aria-pressed', i >= 0 ? 'false' : 'true');
    applyFilter();
    app.index = 0;
    resetFlow();
    renderAll();
    saveUI();
  });
  $('#filterReset').addEventListener('click', () => {
    Object.keys(app.filters).forEach((k) => { app.filters[k] = []; });
    applyFilter();
    app.index = 0;
    resetFlow();
    renderAll();
    saveUI();
  });

  $('#sortBody').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sort]');
    if (!btn) return;
    const key = btn.dataset.sort;
    if (app.sort.key === key) app.sort.dir = app.sort.dir === 'asc' ? 'desc' : 'asc';
    else app.sort = { key, dir: key === 'added' ? 'desc' : key === 'year' ? 'asc' : 'asc' };
    applyFilter();
    app.index = 0;
    resetFlow();
    renderAll();
    saveUI();
  });

  /* Raster: native Button-Aktivierung genügt (Enter/Space) */

  /* Setlisten */
  $('#setSelect').addEventListener('change', (e) => {
    closeSetName(false);
    closeSetDelete(false);
    app.activeSet = e.target.value;
    saveSets();
    saveUI();
    renderSetItems();
    updateStar();
  });
  $('#setNew').addEventListener('click', () => openSetName('new'));
  $('#setRename').addEventListener('click', () => {
    if (activeSetlist()) openSetName('rename');
  });
  $('#setNameOk').addEventListener('click', commitSetName);
  $('#setNameCancel').addEventListener('click', () => closeSetName(true));
  $('#setNameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitSetName();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSetName(true);
    }
  });
  $('#setDelete').addEventListener('click', () => {
    closeSetName(false);
    if (activeSetlist()) openSetDelete();
  });
  $('#setDelOk').addEventListener('click', commitSetDelete);
  $('#setDelCancel').addEventListener('click', () => closeSetDelete(true));
  $('#setDelRow').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSetDelete(true);
    }
  });
  $('#setItems').addEventListener('click', (e) => {
    const pl = e.target.closest('.splay');
    if (pl) {
      const set = activeSetlist();
      const item = set ? set.items[Number(pl.dataset.idx)] : null;
      playItemPreview(item, item ? albumByKey(item.iid) : null);
      return;
    }
    const rm = e.target.closest('.sremove');
    if (rm) {
      const set = activeSetlist();
      if (!set) return;
      set.items.splice(Number(rm.dataset.idx), 1);
      saveSets();
      renderSetItems();
      updateStar();
    }
  });
  $('#setItems').addEventListener('input', (e) => {
    const input = e.target.closest('.snote');
    if (!input) return;
    const set = activeSetlist();
    if (!set) return;
    const item = set.items[Number(input.dataset.idx)];
    if (item) {
      item.note = input.value;
      saveSets();
    }
  });
  $('#setItems').addEventListener('change', (e) => {
    const sel = e.target.closest('.strack');
    if (!sel) return;
    const set = activeSetlist();
    if (!set) return;
    const item = set.items[Number(sel.dataset.idx)];
    if (!item) return;
    item.track = sel.value === '' ? null : Number(sel.value);
    saveSets();
    renderSetItems();
  });
  $('#setTarget').addEventListener('change', (e) => {
    const v = Math.max(0, Math.min(600, Number(e.target.value) || 0));
    app.setopts.target = v;
    e.target.value = String(v);
    saveLocal();
    renderSetItems();
  });

  $('#exportText').addEventListener('click', async () => {
    const set = activeSetlist();
    if (!set) return;
    const text = setAsText(set);
    try {
      await navigator.clipboard.writeText(text);
      toast('Textliste in die Zwischenablage kopiert');
    } catch (err) {
      download(`${slug(set.name)}.txt`, text);
      toast('Textliste als Datei gespeichert');
    }
  });
  $('#exportCsv').addEventListener('click', () => {
    const set = activeSetlist();
    if (!set) return;
    download(`${slug(set.name)}.csv`, setAsCsv(set), 'text/csv;charset=utf-8');
    toast('CSV gespeichert');
  });
  $('#exportJson').addEventListener('click', () => {
    download('setlisten.json', JSON.stringify(exportPayload(), null, 2), 'application/json');
    toast('JSON gespeichert');
  });
  $('#importJson').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    await importPayload(await file.text());
    e.target.value = '';
  });
  $('#printSet').addEventListener('click', printSetlist);

  /* Kopfzeile: Schatten beim Scrollen */
  const onScroll = () => document.body.classList.toggle('is-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* Resize */
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (app.mode === 'flow') renderFlow();
    }, 100);
  });
}

function togglePopover(id) {
  ['filterPanel', 'sortPanel', 'menuPanel'].forEach((p) => {
    if (p !== id) $('#' + p).hidden = true;
  });
  const el = $('#' + id);
  el.hidden = !el.hidden;
  renderCount();
}
function closePopovers() {
  ['filterPanel', 'sortPanel', 'menuPanel'].forEach((p) => { $('#' + p).hidden = true; });
  renderCount();
}
function openSetPanel() {
  $('#setPanel').hidden = false;
  document.body.classList.add('set-open');
  renderSetItems();
  updateStar();
  $('#setBtn').setAttribute('aria-expanded', 'true');
  setTimeout(renderFlow, 320);
}
function closeSetPanel() {
  const inside = $('#setPanel').contains(document.activeElement);
  closeSetName(false);
  closeSetDelete(false);
  $('#setPanel').hidden = true;
  document.body.classList.remove('set-open');
  $('#setBtn').setAttribute('aria-expanded', 'false');
  setTimeout(renderFlow, 320);
  if (inside) focusBack($('#setBtn'));
  wakeIdle();
}
const MODE_LABEL = { flow: 'Flow', grid: 'Raster', glass: 'Glas' };

function setMode(mode) {
  app.mode = MODE_LABEL[mode] ? mode : 'flow';
  const stage = $('#stage');
  const grid = $('#grid');
  const glass = $('#glass');
  stage.style.visibility = app.mode === 'flow' ? '' : 'hidden';
  grid.hidden = app.mode !== 'grid';
  glass.hidden = app.mode !== 'glass';
  document.body.classList.toggle('glass-mode', app.mode === 'glass');
  $$('.viewswitch button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.mode === app.mode));
  });
  if (app.mode === 'grid') {
    app.gridDirty = true;
    renderGrid();
  } else if (app.mode === 'glass') {
    app.glassDirty = true;
    renderGlass();
  } else {
    resetFlow();
    renderFlow();
  }
  updateDock();
  saveUI();
  wakeIdle();
}

/* ============================================================ Einrichtung (lokaler Server) */
const API = {
  async status() {
    try {
      const res = await fetch('api/status', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      data.local = true;
      return data;
    } catch {
      return null;
    }
  },
  async post(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  },
  async progress() {
    try {
      const res = await fetch('api/progress', { cache: 'no-store' });
      return res.ok ? await res.json() : { running: false, idle: true };
    } catch {
      return { running: false, idle: true };
    }
  },
};

const W = { timer: 0 };

function wStep(step) {
  $('#wForm').hidden = step !== 'form';
  $('#wResult').hidden = step !== 'result';
  $('#wProgress').hidden = step !== 'progress';
  $('#wStatic').hidden = step !== 'static';
  const appLoad = $('#wAppLoad');
  if (appLoad) appLoad.hidden = step !== 'appload';
  const appDisc = $('#wAppDisc');
  if (appDisc) appDisc.hidden = step !== 'appdisc';
}

function wError(msg) {
  const el = $('#wError');
  el.hidden = !msg;
  el.textContent = msg || '';
}

function renderWelcome(status) {
  $('#welcome').hidden = false;
  document.body.classList.add('welcome-open');
  wError('');
  stopPolling();
  if (IS_APP) {
    // Erststart in der App: Discogs-Konto verbinden (App holt alles selbst) oder per QR vom Rechner.
    $('#wTitle').textContent = 'Mit Discogs verbinden';
    const lead = $('.wlead');
    if (lead) lead.textContent = 'Die App lädt Sammlung, Cover und Tracklisten direkt von Discogs und legt sie auf dem Gerät ab – danach läuft sie offline. Wer die Sammlung schon am Rechner hat, holt sie stattdessen per QR-Code.';
    const steps = $('.wsteps');
    if (steps) steps.hidden = true;
    const foot = $('.wfoot');
    if (foot) foot.textContent = 'Token, Sammlung, Setlisten und Notizen bleiben auf diesem Gerät.';
    const fields = $('#wForm');
    if (fields) fields.hidden = true;
    const creds = dgCreds();
    const ui = $('#wDUser');
    const ti = $('#wDToken');
    if (ui) ui.value = creds ? creds.user : (ui.value || '');
    if (ti) ti.value = creds ? creds.token : (ti.value || '');
    const appUrl = $('#wAppUrl');
    if (appUrl) appUrl.value = STORE.url || appUrl.value || '';
    wStep('appdisc');
    return;
  }
  if (!status || !status.local) {
    $('#wDemo').hidden = true;
    wStep('static');
    return;
  }
  $('#wForm').hidden = false;
  if (status.configured) {
    $('#wWho').textContent = status.user || 'Discogs-Account';
    $('#wReleases').textContent = status.count ? ` · ${status.count} Alben lokal` : '';
    $('#wSync').textContent = status.count ? 'Sammlung aktualisieren' : 'Sammlung laden';
    const pvBtn = $('#wPreviews');
    if (pvBtn) pvBtn.hidden = !(status.count && !status.previewAlbums);
    wStep('result');
  } else {
    wStep('form');
    setTimeout(() => $('#wUser').focus(), 60);
  }
  if (status.job && status.job.running) {
    wStep('progress');
    renderProgress(status.job);
    startPolling();
  }
}

function stopPolling() {
  if (W.timer) clearInterval(W.timer);
  W.timer = 0;
}

async function tick() {
  const p = await API.progress();
  renderProgress(p);
  if (p.idle) {
    stopPolling();
    return;
  }
  if (!p.running) {
    stopPolling();
    onJobDone(p);
  }
}

function startPolling() {
  stopPolling();
  W.timer = setInterval(tick, 1200);
  tick();
}

function renderProgress(p) {
  const stage = p.stage || (p.name === 'previews' ? 'Vorschauen werden geladen …' : 'Sammlung wird geladen …');
  $('#wStage').textContent = stage;
  $('#wCount').textContent = p.total ? `${p.done} / ${p.total}` : (p.seconds ? `${p.seconds} s` : '');
  if (p.total) {
    $('#wBar').classList.remove('indet');
    $('#wFill').style.width = `${p.percent}%`;
  } else {
    $('#wBar').classList.add('indet');
  }
  const tail = (p.tail || []).slice(-4).join('\n');
  if (tail) $('#wLog').textContent = tail;
}

function onJobDone(p) {
  const ok = p.exit === 0;
  $('#wBar').classList.remove('indet');
  if (ok) {
    $('#wStage').textContent = 'Fertig';
    $('#wFill').style.width = '100%';
    $('#wNote').textContent = p.name === 'demo'
      ? 'Demo-Daten liegen bereit – du kannst die Bibliothek ansehen.'
      : p.name === 'previews'
        ? 'Die Vorschauen liegen in web/previews.json und werden beim nächsten Öffnen geladen.'
        : p.name === 'gaps'
          ? 'Die Lücken-Analyse ist fertig – die Liste öffnet sich gleich.'
          : p.name === 'trivia'
            ? 'Die Trivia liegen in web/trivia.json und erscheinen in der Detailansicht.'
            : 'Die Sammlung liegt jetzt lokal in web/collection.json.';
    $('#wFinish').hidden = false;
    $('#wCancel').textContent = 'Schließen';
    if (p.name === 'trivia') {
      loadTrivia(true).then(() => {
        if (app.detailAlbum) renderTrivia(app.detailAlbum);
      });
    }
    if (p.name === 'gaps') {
      setTimeout(async () => {
        $('#welcome').hidden = true;
        document.body.classList.remove('welcome-open');
        await loadGaps(true);
        openGaps();
      }, 700);
    }
  } else {
    $('#wStage').textContent = 'Abgebrochen';
    wError(`Der Lauf endete mit Code ${p.exit}. Details im Protokoll oben – häufig fehlt der Token oder die Verbindung.`);
    $('#wCancel').textContent = 'Zurück';
  }
}

async function startJob(path, body, stageText, noteText) {
  wError('');
  $('#welcome').hidden = false;
  document.body.classList.add('welcome-open');
  $('#wStage').textContent = stageText;
  $('#wFill').style.width = '0%';
  $('#wBar').classList.add('indet');
  $('#wLog').textContent = '';
  $('#wFinish').hidden = true;
  $('#wCancel').textContent = 'Abbrechen';
  $('#wNote').textContent = noteText || 'Der Fortschritt läuft hier live mit. Das Fenster kann offen bleiben.';
  wStep('progress');
  try {
    const res = await API.post(path, body);
    if (res.job) renderProgress(res.job);
    startPolling();
  } catch (err) {
    wError(err.message);
    wStep('form');
  }
}

function bindWelcome() {
  $('#wForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    wError('');
    const username = $('#wUser').value.trim().replace(/^@/, '');
    const token = $('#wToken').value.trim();
    if (!username || !token) return wError('Bitte Benutzername und Token ausfüllen.');
    const btn = $('#wSubmit');
    btn.disabled = true;
    btn.textContent = 'Prüfe …';
    try {
      const res = await API.post('api/connect', { username, token });
      $('#wToken').value = '';
      $('#wWho').textContent = res.user || username;
      $('#wReleases').textContent = res.releases
        ? ` · ${res.releases} Releases in der Sammlung`
        : ' · Sammlung ist leer';
      $('#wSync').textContent = res.releases ? 'Sammlung laden' : 'Sammlung prüfen';
      wStep('result');
    } catch (err) {
      wError(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Account verbinden';
    }
  });

  $('#wSync').addEventListener('click', () => startJob('api/sync', {}, 'Sammlung wird geladen …'));
  const previewsNote = 'Die Vorschauen kommen von Apple Music (iTunes). Bei 3,2 s pro Anfrage dauert das für 500 Alben etwa 45 Minuten, für über 2500 Alben mehrere Stunden. Der Fortschritt läuft live mit, Abbrechen ist jederzeit möglich.';
  const startPreviews = () => startJob('api/previews', {}, 'Vorschauen werden geladen …', previewsNote);
  $('#wPreviews')?.addEventListener('click', startPreviews);
  $('#dPvLoad')?.addEventListener('click', () => {
    closeDetail();
    startPreviews();
  });
  $('#wDemo').addEventListener('click', () => startJob('api/demo', {}, 'Demo-Daten werden erzeugt …'));
  $('#wChange').addEventListener('click', () => {
    wStep('form');
    $('#wUser').value = '';
    $('#wUser').focus();
  });
  $('#wFinish').addEventListener('click', () => location.reload());
  $('#wCancel').addEventListener('click', async () => {
    if (!$('#wFinish').hidden) return location.reload();
    try {
      await API.post('api/cancel', {});
    } catch {
      /* egal – Hauptsache zurück */
    }
    stopPolling();
    const status = await API.status();
    renderWelcome(status || { local: false });
  });
  $('#demoConnect').addEventListener('click', async () => {
    renderWelcome(await API.status());
  });
  /* App: Discogs-Konto verbinden (Erststart) */
  $('#wDGo')?.addEventListener('click', async () => {
    const err = $('#wDErr');
    err.hidden = true;
    const creds = {
      user: ($('#wDUser').value || '').trim().replace(/^@/, ''),
      token: ($('#wDToken').value || '').trim(),
    };
    if (!creds.user || !creds.token) {
      err.hidden = false;
      err.textContent = 'Bitte Discogs-Benutzername und Token eintragen.';
      return;
    }
    const btn = $('#wDGo');
    const cancel = $('#wDCancel');
    btn.disabled = true;
    btn.textContent = 'Lädt …';
    cancel.hidden = false;
    const ok = await dgSync(creds, {
      stage: $('#wDStage'), count: $('#wDCount'), bar: $('#wDBar'), fill: $('#wDFill'),
      err, log: $('#wDLog'),
    });
    btn.disabled = false;
    btn.textContent = 'Sammlung laden';
    cancel.hidden = true;
    if (ok) {
      $('#wDStage').textContent = 'Fertig – Bibliothek öffnet sich …';
      setTimeout(() => location.reload(), 900);
    }
  });
  $('#wDCancel')?.addEventListener('click', () => {
    if (DG.running) {
      DG.cancel = true;
      $('#wDStage').textContent = 'Wird abgebrochen – Stand wird gespeichert …';
    } else {
      $('#wDLog').hidden = true;
      $('#wDStage').textContent = 'Bereit';
    }
  });
  const appWelcomeText = (step) => {
    const title = $('#wTitle');
    const lead = $('.wlead');
    if (step === 'appload') {
      if (title) title.textContent = 'Vom Rechner holen';
      if (lead) lead.textContent = 'Die App holt Sammlung, Cover und was sonst im Ordner web/ liegt von deinem Rechner – per QR-Code (☰ → Aufs Handy) oder Adresse. Danach läuft sie offline.';
    } else {
      if (title) title.textContent = 'Mit Discogs verbinden';
      if (lead) lead.textContent = 'Die App lädt Sammlung, Cover und Tracklisten direkt von Discogs und legt sie auf dem Gerät ab – danach läuft sie offline. Wer die Sammlung schon am Rechner hat, holt sie stattdessen per QR-Code.';
    }
  };
  $('#wDFromPc')?.addEventListener('click', () => {
    $('#wAppUrl').value = STORE.url || $('#wAppUrl').value || '';
    wStep('appload');
    appWelcomeText('appload');
  });
  $('#wAppDiscBtn')?.addEventListener('click', () => {
    wStep('appdisc');
    appWelcomeText('appdisc');
  });

  /* App: Sammlung vom Server holen (erster Start) */
  $('#wAppGo')?.addEventListener('click', async () => {
    const btn = $('#wAppGo');
    btn.disabled = true;
    btn.textContent = 'Lädt …';
    const ok = await appPullData({
      url: $('#wAppUrl'), stage: $('#wAppStage'), count: $('#wAppCount'),
      bar: $('#wAppBar'), fill: $('#wAppFill'), err: $('#wAppErr'),
    });
    btn.disabled = false;
    btn.textContent = 'Sammlung laden';
    if (ok) {
      $('#wAppStage').textContent = 'Fertig – Bibliothek öffnet sich …';
      setTimeout(() => location.reload(), 700);
    }
  });
}

/* ============================================================ Lücken */
const GAPS = { data: null, expanded: new Set() };

async function loadGaps(force) {
  if (GAPS.data && !force) return GAPS.data;
  try {
    GAPS.data = await loadJsonFile('gaps.json');
  } catch (err) {
    GAPS.data = null;
  }
  return GAPS.data;
}

function gapsCard(m, i) {
  const year = m.year && m.year < 9999 ? String(m.year) : 'Jahr unbekannt';
  const lazy = i > 5 ? ' loading="lazy"' : '';
  const cover = m.thumb
    ? `<img src="${esc(m.thumb)}" alt=""${lazy} referrerpolicy="no-referrer" decoding="async">`
    : `<span>${esc((m.title || '?').slice(0, 1))}</span>`;
  const url = `https://www.discogs.com/master/${esc(String(m.master_id))}`;
  return `<a class="gaps-item" href="${url}" target="_blank" rel="noopener noreferrer" title="Bei Discogs ansehen">
    <span class="gaps-cover">${cover}</span>
    <span class="gaps-title">${esc(m.title)}</span>
    <span class="gaps-meta">${esc(year)}</span>
  </a>`;
}

function renderGaps() {
  const body = $('#gapsBody');
  const empty = $('#gapsEmpty');
  const sub = $('#gapsSub');
  const foot = $('#gapsFootHint');
  const d = GAPS.data;
  if (!d || !(d.artists || []).length) {
    empty.hidden = false;
    body.innerHTML = '';
    sub.textContent = '';
    foot.textContent = '';
    return;
  }
  empty.hidden = true;
  const m = d.meta || {};
  sub.textContent = `${m.missing} fehlende Alben bei ${m.artists} Künstlern · Stand ${fmtDate(m.generated_at)}`;
  foot.textContent = `Basis: ${m.collection} Alben, ab ${m.min_albums} Alben pro Künstler`;
  const limit = 6;
  body.innerHTML = d.artists.map((a) => {
    const open = GAPS.expanded.has(a.name);
    const shown = open ? a.missing : a.missing.slice(0, limit);
    const rest = a.missing.length - shown.length;
    return `<section class="gaps-artist">
      <div class="gaps-artist-head">
        <h3>${esc(a.name)}</h3>
        <span>${a.owned} in der Sammlung · ${a.missing.length} fehlen</span>
      </div>
      <div class="gaps-grid">${shown.map((m, i) => gapsCard(m, i)).join('')}</div>
      ${rest > 0 ? `<button class="gaps-more" data-artist="${esc(a.name)}">+ ${rest} weitere anzeigen</button>` : ''}
    </section>`;
  }).join('');
}

async function openGaps() {
  $('#gaps').hidden = false;
  document.body.classList.add('gaps-open');
  await loadGaps();
  renderGaps();
}

function closeGaps() {
  const inside = $('#gaps').contains(document.activeElement);
  $('#gaps').hidden = true;
  document.body.classList.remove('gaps-open');
  if (inside) focusBack($('#menuBtn'));
  wakeIdle();
}

/* ============================================================ Spotify */
const SP = { status: null };

function spError(msg) {
  const el = $('#spErr');
  el.hidden = !msg;
  el.textContent = msg || '';
}

function spotifyTracks() {
  const set = activeSetlist();
  if (!set) return [];
  return set.items.map((it) => {
    const a = albumByKey(it.iid);
    if (!a) return null;
    const tl = a.tracklist || [];
    const idx = it.track != null ? Number(it.track) : 0;
    const track = tl[idx] || tl[0] || null;
    return { artist: a.artist || '', album: a.title || '', title: (track && track.title) || a.title || '' };
  }).filter(Boolean);
}

async function openSpotify() {
  const status = await API.status();
  if (!status || !status.local) {
    $('#spDlg').hidden = false;
    $('#spCfgRow').hidden = true;
    $('#spRedirectRow').hidden = true;
    $('#spSave').hidden = true;
    $('#spConnect').hidden = true;
    $('#spCreate').hidden = true;
    $('#spLead').textContent = IS_APP
      ? 'Der Spotify-Export braucht den lokalen Server am Rechner. In der App geht es nicht – „Liste kopieren“ funktioniert.'
      : 'Der Spotify-Export braucht den lokalen Server (start.cmd). Auf einer rein statischen Seite gibt es diesen Weg nicht.';
    return;
  }
  SP.status = status || {};
  const cfg = !!SP.status.spotifyConfigured;
  const con = !!SP.status.spotifyConnected;
  spError('');
  $('#spLog').hidden = true;
  $('#spLog').textContent = '';
  $('#spClient').value = '';
  $('#spRedirect').textContent = `${location.origin}/callback`;
  $('#spCfgRow').hidden = cfg;
  $('#spRedirectRow').hidden = cfg;
  $('#spSave').hidden = cfg;
  $('#spConnect').hidden = !cfg || con;
  $('#spCreate').hidden = !con;
  $('#spCreate').disabled = false;
  $('#spCreate').textContent = 'Playlist erstellen';
  $('#spLead').textContent = con
    ? 'Verbunden. Die Titel der aktuellen Setliste werden gesucht und als private Playlist abgelegt.'
    : cfg
      ? 'Client-ID hinterlegt. Jetzt einmalig mit Spotify verbinden – der Browser öffnet die Anmeldung.'
      : 'Einmalig einrichten: eigene Spotify-App anlegen, Client-ID eintragen, verbinden. Kein Passwort, kein Secret – OAuth mit PKCE, alles bleibt auf diesem Rechner.';
  $('#spDlg').hidden = false;
}

function closeSpotify() {
  $('#spDlg').hidden = true;
}

async function spCreatePlaylist() {
  const tracks = spotifyTracks();
  if (!tracks.length) return spError('Die Setliste ist leer.');
  const set = activeSetlist();
  const name = `${set ? set.name : 'LP-Bibliothek'} · ${new Date().toLocaleDateString('de-DE')}`;
  const btn = $('#spCreate');
  btn.disabled = true;
  btn.textContent = 'Suche Titel …';
  spError('');
  const log = $('#spLog');
  log.hidden = false;
  log.textContent = `0 / ${tracks.length} gesucht …`;
  try {
    const res = await API.post('api/spotify/export', { name, tracks });
    const miss = (res.missed || []).map((m) => `${m.artist} – ${m.title}`).join('\n');
    log.textContent = `${res.added} von ${res.total} Titeln übernommen`
      + (res.missed_total ? `\nNicht gefunden (${res.missed_total}):\n${miss}` : '')
      + (res.playlist && res.playlist.url ? `\n\n${res.playlist.url}` : '');
    toast(`${res.added} Titel in der Playlist`);
  } catch (err) {
    spError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Playlist erstellen';
  }
}

function bindExtras() {
  $('#gapsBtn').addEventListener('click', () => { closePopovers(); openGaps(); });
  $('#gapsClose').addEventListener('click', closeGaps);
  $('#gaps').addEventListener('click', (e) => {
    if (e.target === $('#gaps')) closeGaps();
  });
  $('#gapsBody').addEventListener('click', (e) => {
    const more = e.target.closest('.gaps-more');
    if (!more) return;
    const name = more.dataset.artist;
    if (name) {
      GAPS.expanded.add(name);
      renderGaps();
    }
  });
  const runGaps = () => {
    closeGaps();
    startJob('api/gaps', {}, 'Lücken werden gesucht …',
      'Discogs wird nach den Alben der Kern-Künstler gefragt (etwa 60 Anfragen, 1–3 Minuten). Danach öffnet sich die Liste.');
  };
  $('#gapsRun').addEventListener('click', runGaps);
  $('#gapsRefresh').addEventListener('click', runGaps);

  $('#triviaBtn').addEventListener('click', () => {
    closePopovers();
    startJob('api/trivia', {}, 'Trivia wird gesammelt …',
      'Für jedes Album wird deutschsprachige (sonst englische) Wikipedia nach Entstehung, Aufnahme und Besetzung gefragt – etwa eine Sekunde pro Album.');
  });

  $('#themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem(KEY_THEME, next); } catch (err) { /* egal */ }
    applyTheme(next);
    toast(next === 'light' ? 'Heller Modus' : 'Dunkler Modus');
  });

  $('#spotifyBtn').addEventListener('click', openSpotify);
  $('#spCancel').addEventListener('click', closeSpotify);
  $('#spDlg').addEventListener('click', (e) => {
    if (e.target === $('#spDlg')) closeSpotify();
  });
  $('#spSave').addEventListener('click', async () => {
    const id = $('#spClient').value.trim();
    if (!id) return spError('Bitte die Client-ID einfügen.');
    try {
      const res = await API.post('api/spotify/config', { client_id: id });
      spError('');
      if (res.redirect) $('#spRedirect').textContent = res.redirect;
      await openSpotify();
    } catch (err) {
      spError(err.message);
    }
  });
  $('#spConnect').addEventListener('click', async () => {
    try {
      const res = await API.post('api/spotify/login', {});
      if (res.url) window.open(res.url, '_blank', 'noopener');
    } catch (err) {
      spError(err.message);
    }
  });
  $('#spCreate').addEventListener('click', spCreatePlaylist);
  $('#spCopy').addEventListener('click', async () => {
    const lines = spotifyTracks().map((t) => `${t.artist} – ${t.title}`);
    if (!lines.length) return spError('Die Setliste ist leer.');
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast('Titelliste kopiert');
    } catch (err) {
      download('setliste-spotify.txt', lines.join('\n'), 'text/plain');
      toast('Titelliste als Datei gespeichert');
    }
  });

  /* App: Daten aktualisieren (Menue ☰) */
  const closeAppDlg = () => { $('#appDlg').hidden = true; };
  $('#appDataBtn')?.addEventListener('click', () => {
    closePopovers();
    $('#appUrl').value = STORE.url || '';
    $('#appErr').hidden = true;
    $('#appErr').textContent = '';
    $('#appStage').textContent = 'Bereit';
    $('#appCount').textContent = '';
    $('#appBar').classList.remove('indet');
    $('#appFill').style.width = '0%';
    const hasCreds = !!dgCreds();
    $('#appDgGo').hidden = !hasCreds;
    $('#appDgHint').hidden = hasCreds;
    $('#appDlg').hidden = false;
  });
  $('#appDgGo')?.addEventListener('click', async () => {
    const creds = dgCreds();
    if (!creds) return;
    const btn = $('#appDgGo');
    btn.disabled = true;
    btn.textContent = 'Lädt …';
    const ok = await dgSync(creds, {
      stage: $('#appStage'), count: $('#appCount'), bar: $('#appBar'), fill: $('#appFill'), err: $('#appErr'), log: null,
    });
    btn.disabled = false;
    btn.textContent = 'Von Discogs aktualisieren';
    if (ok) {
      $('#appStage').textContent = 'Fertig – App wird neu geladen …';
      setTimeout(() => location.reload(), 900);
    }
  });
  $('#appCancel')?.addEventListener('click', () => {
    if (DG.running) DG.cancel = true;   // laufender Discogs-Abgleich wird sauber beendet
    closeAppDlg();
  });
  $('#appDlg')?.addEventListener('click', (e) => {
    if (e.target === $('#appDlg')) closeAppDlg();
  });
  $('#appGo')?.addEventListener('click', async () => {
    const btn = $('#appGo');
    btn.disabled = true;
    btn.textContent = 'Lädt …';
    const ok = await appPullData({
      url: $('#appUrl'), stage: $('#appStage'), count: $('#appCount'),
      bar: $('#appBar'), fill: $('#appFill'), err: $('#appErr'),
    });
    btn.disabled = false;
    btn.textContent = 'Aktualisieren';
    if (ok) {
      $('#appStage').textContent = 'Fertig – App wird neu geladen …';
      setTimeout(() => location.reload(), 700);
    }
  });
  $('#appQr')?.addEventListener('click', () => appScanInto($('#appUrl'), $('#appGo')));

  /* Aufs Handy: QR-Code zeigen (Rechner) und scannen (App) */
  $('#phoneBtn')?.addEventListener('click', openPhoneQr);
  $('#phoneClose')?.addEventListener('click', () => { $('#phoneDlg').hidden = true; });
  $('#phoneDlg')?.addEventListener('click', (e) => {
    if (e.target === $('#phoneDlg')) $('#phoneDlg').hidden = true;
  });
  $('#scanCancel')?.addEventListener('click', () => qrScanStop(null));
  $('#wAppQr')?.addEventListener('click', () => appScanInto($('#wAppUrl'), $('#wAppGo')));
}


/* ============================================================ Theme */
const KEY_THEME = 'lpb.theme';

function preferredTheme() {
  try {
    const saved = localStorage.getItem(KEY_THEME);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch (err) { /* egal */ }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const btn = document.getElementById('themeBtn');
  if (btn) btn.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f6f4f0' : '#101012');
  // Android: Inhalte der Systemleisten (Uhr, Akku) folgen der App, nicht der Systemeinstellung
  if (IS_APP && window.Capacitor) {
    try {
      const cap = window.Capacitor;
      const sb = (cap.Plugins && cap.Plugins.SystemBars) || (typeof cap.registerPlugin === 'function' ? cap.registerPlugin('SystemBars') : null);
      if (sb && sb.setStyle) sb.setStyle({ style: theme === 'dark' ? 'DARK' : 'LIGHT' }).catch(() => {});
    } catch (err) { /* egal */ }
  }
}

applyTheme(preferredTheme());

/* ============================================================ Aufs Handy (QR) */
/* Der Rechner zeigt einen QR-Code mit der Adresse, unter der Sammlung und Cover erreichbar
   sind; die App scannt ihn (Kamera + BarcodeDetector) oder man tippt die Adresse ein. */
async function apiLan() {
  try {
    const res = await fetch('api/lan', { cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) { return null; }
}

function renderQr(text, box) {
  if (!box || typeof qrcode !== 'function') { if (box) box.hidden = true; return false; }
  const qr = qrcode(0, 'M');
  qr.addData(String(text));
  qr.make();
  box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  const svg = box.querySelector('svg');
  if (svg) { svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%'); }
  box.hidden = false;
  return true;
}

function pickLanUrl(urls) {
  const score = (u) => (/^http:\/\/(192\.168\.|10\.)/.test(u) ? 0 : /^http:\/\/100\./.test(u) ? 3 : /^http:\/\/172\./.test(u) ? 1 : 2);
  return (urls || []).slice().sort((a, b) => score(a) - score(b))[0] || '';
}

async function openPhoneQr() {
  closePopovers();
  const box = $('#qrBox');
  const addr = $('#qrAddr');
  const hint = $('#phoneHint');
  const lead = $('#phoneLead');
  box.hidden = true;
  box.innerHTML = '';
  addr.textContent = '';
  hint.hidden = true;
  $('#phoneDlg').hidden = false;
  const info = await apiLan();
  let url = '';
  let note = '';
  if (info === null) {
    url = new URL('.', location.href).href;
    note = 'Diese Seite liefert die Sammlung selbst aus – in der App den QR scannen oder die Adresse eintippen.';
  } else if (info.lan && (info.urls || []).length) {
    url = pickLanUrl(info.urls);
    note = 'Handy und Rechner müssen im selben WLAN sein. Der Server wird nur zum Holen gebraucht – danach läuft die App offline.';
  } else {
    note = 'Der Server ist gerade nur auf diesem Rechner erreichbar (127.0.0.1). Statt start.cmd jetzt start_lan.cmd starten (oder python app_server.py --lan) und dieses Fenster neu öffnen.';
  }
  if (url) {
    lead.textContent = 'In der Android-App „QR-Code scannen“ antippen und diesen Code anvisieren – die App holt dann Sammlung und Cover.';
    addr.textContent = url;
    renderQr(url, box);
  } else {
    lead.textContent = 'Noch keine Adresse fürs Handy.';
  }
  hint.textContent = note;
  hint.hidden = !note;
}

/* --- QR-Scanner (App): Kamera + BarcodeDetector, kein zusaetzliches Plugin --- */
const SCAN = { stream: null, timer: 0, resolve: null };

function qrScanStop(value) {
  if (SCAN.timer) { clearTimeout(SCAN.timer); SCAN.timer = 0; }
  if (SCAN.stream) { SCAN.stream.getTracks().forEach((t) => t.stop()); SCAN.stream = null; }
  const v = $('#scanVideo');
  if (v) {
    try { v.pause(); } catch (err) { /* egal */ }
    v.srcObject = null;
  }
  const dlg = $('#scanDlg');
  if (dlg) dlg.hidden = true;
  const res = SCAN.resolve;
  SCAN.resolve = null;
  if (res) res(value || null);
}

function startQrScan() {
  const hint = $('#scanHint');
  return new Promise((resolve) => {
    (async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        toast('Diese Version kann nicht scannen – Adresse eintippen');
        resolve(null);
        return;
      }
      if (typeof BarcodeDetector !== 'function') {
        toast('QR-Scanner braucht Google Play Services – Adresse eintippen');
        resolve(null);
        return;
      }
      if (SCAN.resolve) qrScanStop(null);
      SCAN.resolve = resolve;
      $('#scanDlg').hidden = false;
      hint.textContent = 'Kamera wird geöffnet …';
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (!SCAN.resolve) { stream.getTracks().forEach((t) => t.stop()); return; }
        SCAN.stream = stream;
        const v = $('#scanVideo');
        v.srcObject = stream;
        await v.play();
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        hint.textContent = 'QR-Code auf dem Bildschirm des Rechners anvisieren';
        const tick = async () => {
          if (!SCAN.stream) return;
          try {
            const codes = await detector.detect(v);
            const hit = codes.map((c) => String(c.rawValue || '').trim()).find((x) => /^https?:\/\//i.test(x));
            if (hit) { qrScanStop(hit); return; }
          } catch (err) { /* Bild noch nicht bereit */ }
          SCAN.timer = setTimeout(tick, 140);
        };
        SCAN.timer = setTimeout(tick, 300);
      } catch (err) {
        const msg = err && err.name === 'NotAllowedError' ? 'Kamera-Zugriff abgelehnt – in den Android-Einstellungen erlauben oder Adresse eintippen'
          : `Kamera nicht verfügbar (${err && err.message ? err.message : err})`;
        hint.textContent = msg;
      }
    })();
  });
}

async function appScanInto(urlInput, goBtn) {
  const value = await startQrScan();
  if (!value) return;
  urlInput.value = value;
  goBtn.click();
}

/* ============================================================ Android-App (Capacitor) */
function applyAppMode() {
  if (!IS_APP) return;
  // Was den lokalen Assistenten braucht (Sync, Vorschauen, Lücken, Trivia), gibt es in der App nicht.
  ['#triviaBtn', '#gapsRun', '#gapsRefresh', '#dPvLoad', '#wDemo', '#wSync', '#wPreviews', '#phoneBtn', '#fsBtn'].forEach((s) => {
    const el = $(s);
    if (el) el.hidden = true;
  });
  const foot = $('.menu-foot');
  if (foot) foot.textContent = '← → blättern · Enter Details · P Vorschau · R Zufall · S Setliste · G Gig';
  const dataBtn = $('#appDataBtn');
  if (dataBtn) dataBtn.hidden = false;
  const hint = $('#gapsHint');
  if (hint) hint.textContent = 'Die Analyse wird am Rechner erstellt und mit den Daten aufs Handy geholt.';
  const gp = $('#gapsEmpty p');
  if (gp) gp.textContent = 'Für diese Sammlung liegt keine Lücken-Analyse vor.';
}

/* Zurück-Taste am Handy: schließt zuerst, was offen ist – wie Escape am Rechner. */
function appBackConsumed() {
  if (!$('#scanDlg').hidden) { qrScanStop(null); return true; }
  if (gig.open) { closeGig(); return true; }
  if (!$('#spDlg').hidden) { closeSpotify(); return true; }
  if (!$('#phoneDlg').hidden) { $('#phoneDlg').hidden = true; return true; }
  if (!$('#appDlg').hidden) { $('#appDlg').hidden = true; return true; }
  if (!$('#stats').hidden) { closeStats(); return true; }
  if (!$('#gaps').hidden) { closeGaps(); return true; }
  if (!$('#detail').hidden) { closeDetail(); return true; }
  if (!$('#setPanel').hidden) { closeSetPanel(); return true; }
  if (!$('#filterPanel').hidden || !$('#sortPanel').hidden || !$('#menuPanel').hidden) { closePopovers(); return true; }
  if (document.body.classList.contains('fs-mode')) { toggleFullscreen(); return true; }
  return false;
}

function bindAppBack() {
  if (!IS_APP) return;
  const cap = window.Capacitor;
  const App = (cap.Plugins && cap.Plugins.App) || (typeof cap.registerPlugin === 'function' ? cap.registerPlugin('App') : null);
  if (!App || typeof App.addListener !== 'function') return;
  App.addListener('backButton', () => {
    if (appBackConsumed()) return;
    if (typeof App.minimizeApp === 'function') App.minimizeApp();
  });
}

/* ============================================================ Start */
async function init() {
  restoreUI();
  $('#search').value = app.query;
  bindWelcome();
  bindExtras();          // Theme, Lücken und Spotify auch im Einrichtungsfenster bedienbar
  applyAppMode();
  bindAppBack();
  if (IS_APP) await storeInit();   // Daten im App-Speicher nachsehen (vom Server geholt)
  const status = await API.status();
  app.serverLocal = !!(status && status.local);
  if (status && status.count === 0) {
    document.title = 'LP · Bibliothek – einrichten';
    return renderWelcome(status);
  }
  try {
    await loadCollection();
  } catch (err) {
    return renderWelcome(status);
  }
  loadLocal();
  loadSets();
  buildFacets();
  applyFilter();
  if (app.restoreCurrent) {
    const pos = app.view.findIndex((a) => a.key === String(app.restoreCurrent));
    app.index = pos >= 0 ? pos : 0;
  }
  app.index = Math.max(0, Math.min(app.view.length - 1, app.index));
  bindEvents();
  bindSetDnD();
  setMode(app.mode);
  applyIdleUi();
  renderAll();
  if (app.mode === 'grid') renderGrid();
  updateStar();
  if (location.hash) applyHash();
  if (app.meta && app.meta.count) {
    document.title = `LP · Bibliothek – ${app.meta.count} Alben`;
  }
  loadPreviews();  // Clips nachladen, sobald die Seite steht
}

init();
