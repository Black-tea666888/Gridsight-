import { TEXT } from './text.js';
import { Glow } from './glow.js';
import { Globe, DIVE, vec } from './globe.js';
import { questions, seedOf, streak, today } from './quiz.js';
import { rankSuggestions } from '../core/geo.js';
import { GRID, loadPoints, loadRoofGrid, loadRoofTile, loadPanels, lonOf, latOf, xOf, yOf, metresPerUnit, hectares, quarter, POWER, nearby, totals, plantSet, fabSet, centreSet, factorySet } from './data.js';

const $ = (id) => document.getElementById(id), L = window.L;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const KINDS = ['solar', 'roof', 'onshore', 'offshore', 'plant', 'fab', 'tech', 'dc'];
const COLOR = { solar: [1, 0.76, 0.2], roof: [1, 0.42, 0.67], onshore: [0.25, 0.92, 0.76], offshore: [0.36, 0.6, 1], plant: [1, 0.55, 0.28], fab: [0.75, 0.56, 1], tech: [0.98, 0.45, 0.9], dc: [0.82, 0.88, 1] };
const FUEL = ['nuclear', 'hydro', 'coal', 'gas', 'oil', 'geo', 'bio', 'store'], FUELC = [[0.86, 1, 0.32], [0.42, 0.85, 1], [0.72, 0.68, 0.66], [1, 0.55, 0.28], [0.86, 0.4, 0.36], [1, 0.36, 0.5], [0.6, 0.86, 0.38], [0.9, 0.9, 1]];
const fuelCss = (f) => `rgb(${FUELC[f].map((v) => Math.round(v * 255)).join(' ')})`;
const css = (k) => `rgb(${COLOR[k].map((v) => Math.round(v * 255)).join(' ')})`;
const LAST = 29, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const saved = (() => { try { return JSON.parse(localStorage.getItem('gridsight.energy') || '{}'); } catch { return {}; } })();
const keep = (o) => { Object.assign(saved, o); try { localStorage.setItem('gridsight.energy', JSON.stringify(saved)); } catch { /* private mode */ } };

let lang = saved.lang || (/^(zh|ja|es)/.exec(navigator.language || '') || ['en'])[0];
if (!TEXT[lang]) lang = 'en';
const t = (k, o = {}) => (TEXT[lang][k] ?? TEXT.en[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => o[n] ?? '');
const loc = () => ({ zh: 'zh-Hant-TW', ja: 'ja', es: 'es', en: 'en' })[lang];
// Building a formatter is slow and the counters ask for one on every frame, so each is made once.
const made = new Map(), once = (k, f) => { const id = `${loc()} ${k}`; if (!made.has(id)) made.set(id, f(loc())); return made.get(id); };
const num = (v, d = 0) => once(`n${d}`, (l) => new Intl.NumberFormat(l, { maximumFractionDigits: d })).format(v);
const round = (v) => { const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, v))) - 1); return Math.round(v / p) * p; };
const place = (code) => { if (!code) return ''; if (code.length !== 2) return code; try { return once('r', (l) => new Intl.DisplayNames([l], { type: 'region' })).of(code); } catch { return code; } };
const when = (q) => { if (q <= 0) return t('since'); const { year, part } = quarter(q); return once('d', (l) => new Intl.DateTimeFormat(l, { year: 'numeric', month: 'short' })).format(new Date(year, part * 3 - 2, 15)); };

// ---------- state ----------
const S = { data: {}, layer: {}, on: Object.fromEntries(KINDS.map((k) => [k, saved.on?.[k] !== false])), t: LAST, countries: [], roofTotal: 0, tiles: new Map(), roofIndex: new Set(), panelIndex: new Set(), sat: false, satBy: 'auto', pick: null };
window.__energy = S;

// ---------- map ----------
const map = L.map('map', { zoomControl: false, minZoom: 2, maxZoom: 19, worldCopyJump: true, zoomSnap: 0.5, wheelPxPerZoomLevel: 90, attributionControl: false }).setView([24, 60], innerWidth < 700 ? 2 : 3);
if (matchMedia('(min-width: 900px) and (pointer: fine)').matches) L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.attribution({ position: 'bottomright', prefix: false }).addTo(map);
map.createPane('names').style.cssText = 'z-index:640;pointer-events:none';
// Esri's dark canvas; its tiles stop at zoom 16 and are enlarged beyond that.
// On a sharp screen the map takes tiles of one level deeper, so pictures and names are as fine as the screen.
const retina = window.devicePixelRatio > 1.4 && !navigator.connection?.saveData, deep = (native) => ({ maxZoom: retina ? 20 : 19, maxNativeZoom: retina ? native - 1 : native, detectRetina: retina });
const dark = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { ...deep(16), attribution: 'Map &copy; Esri', className: 'night' });
const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { ...deep(19), attribution: 'Imagery &copy; Esri' });
const names = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 16, pane: 'names', opacity: 0.8 });
dark.addTo(map); names.addTo(map);
map.attributionControl.addAttribution('&copy; OpenStreetMap · GRW · DeepOWT · WRI · Xsciens');
function base(on) {
  if (S.sat !== on) { S.sat = on; (on ? sat : dark).addTo(map); map.removeLayer(on ? dark : sat); }
  $('satBtn').setAttribute('aria-pressed', on); $('satBtn').lastElementChild.textContent = t(on ? 'lightDark' : 'lightSat');
}

let glow = null;
try { glow = new Glow(map, $('glow')); } catch { fail('noGl'); }
function fail(k) { $('load').hidden = true; $('toast').textContent = t(k); $('toast').hidden = false; }
let toastT = 0;
function toast(k) { say(t(k)); }
function say(text) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 4000); }

// ---------- the globe ----------
let globe = null; S.flat = !!saved.flat; S.home = saved.home || null;
let roomAt = -1e9, roomIs = null, tour = null;
/** tall: a phone upright. low: a phone on its side, panels at the left. wide: everything else. */
function shape() { return innerHeight <= 520 && innerWidth > innerHeight ? 'low' : innerWidth < 900 ? 'tall' : 'wide'; }
/** How far the middle of the free part lies from the middle of the screen when a card is open. */
function aside() { const m = shape(); if (m === 'wide' && tour) return [0, 60]; return m === 'tall' ? [0, Math.min($(tour ? 'tour' : 'card').offsetHeight, innerHeight * 0.62) / 2] : [m === 'low' ? -186 : -215, 0]; }
/** The free part of the screen, so the globe is never behind a panel. */
function room() {
  const now = performance.now(); if (roomIs && now - roomAt < 180) return roomIs; roomAt = now;
  const w = innerWidth, h = innerHeight, open = !$('card').hidden, dock = $(tour ? 'tour' : 'dock').getBoundingClientRect().top || h * 0.7, m = shape(); let left = 0, top = 72, bottom = dock;
  if (m === 'low') { left = 372; top = 8; bottom = h - 14; } else if (m === 'wide') { top = 90; left = open ? 430 : 0; } else if (open) bottom = h - $('card').offsetHeight - 26;
  // 0.7746 of the radius unit is what the eye sees of the globe
  return roomIs = { x: (left + w) / 2, y: (top + bottom) / 2, r: Math.max(60, Math.min((w - left) * 0.47, (bottom - top) * 0.485)) / 0.7746 };
}
/** Hands over to the flat map at the same place and scale. */
function toMap(lat, lon, z = DIVE) { map.setView([lat, lon], z, { animate: false }); globe.leave(); dimWords(); detail(); }
async function dive(lat, lon) { if (await globe.turn(lat, lon, DIVE, 1250, true)) { toMap(lat, lon); return true; } return false; }
// A pinch that began on the globe goes on here, the way Leaflet moves the map under two fingers.
let held = null;
function onCarry(f, dx = 0, dy = 0) {
  if (!f) { if (held) { const { c, z } = held; held = null; const to = map._limitZoom(z); if (map.options.zoomAnimation && !calm) map._animateZoom(c, to, true, true); else map._resetView(c, to); } return; }
  if (!held) { map._stop(); held = { c: map.getCenter(), z: map.getZoom() }; map._moveStart(true, false); }
  held.z = Math.max(DIVE, Math.min(19, held.z + Math.log2(f))); held.c = map.unproject(map.project(held.c, held.z).subtract([dx, dy]), held.z); map._move(held.c, held.z, { pinch: true });
}
function space(at) { globe.enter(at); dimWords(); history.replaceState(history.state, '', location.pathname + location.search); }
const ICON = { flat: 'M3 6l6-2.500 6 2.500 6-2.500v14.500l-6 2.500-6-2.500-6 2.500zM9 3.500V18M15 6v14.500', solid: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3.500 12h17M12 3c3.200 2.600 3.200 15.400 0 18M12 3c-3.200 2.600-3.200 15.400 0 18' };
function dimWords() { const k = globe?.on ? 'flat' : 'solid'; $('dimBtn').hidden = !globe; $('dimBtn').lastElementChild.textContent = t(k); $('dimIcon').setAttribute('d', ICON[k]); $('globe').setAttribute('aria-label', t('globeL')); }
try {
  if (glow) globe = new Globe($('globe'), { room, calm, onLand: (lat, lon) => toMap(lat, lon), onCarry, onTap: tapGlobe });
  globe?.textures().then(() => globe.choose(S.nation)).catch(() => {});
} catch { globe = null; }
S.globe = globe;
$('dimBtn').addEventListener('click', () => {
  closeCard(); S.flat = globe.on; keep({ flat: S.flat }); if (globe.on) toMap(globe.lat, globe.lon, innerWidth < 700 ? 2.5 : 3); else { const c = map.getCenter(); space({ lat: c.lat, lng: c.lng, zoom: Math.min(6, map.getZoom()) }); }
});
map.on('zoomend', () => { if (globe && !S.flat && !globe.on && map.getZoom() < DIVE && $('card').hidden) { const c = map.getCenter(); space({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }); } });
const buzz = () => { try { navigator.vibrate?.(8); } catch { /* not allowed here */ } };
/** A ring where the finger went down, so a tap is answered before anything has loaded. */
function ripple(x, y) { if (calm) return; const e = document.createElement('i'); e.className = 'ripple'; e.style.cssText = `left:${x}px;top:${y}px`; document.body.append(e); e.addEventListener('animationend', () => e.remove()); setTimeout(() => e.remove(), 900); }
function tapGlobe(x, y) {
  ripple(x, y);
  $('menu').hidden = true; $('menuBtn').setAttribute('aria-expanded', false); if (!$('sug').hidden) { $('sug').hidden = true; return; } if (document.activeElement === $('q')) $('q').blur();
  if (tour) return;
  const at = globe.placeAt(x, y), code = at && globe.landAt(at.lat, at.lon), near = globe.towerAt(x, y, 12);
  // A tower of the neighbours only counts when the finger is right on it.
  const from = near?.k && S.countries[S.data[near.k].c[near.i]], hit = near && (!code || !from || from === code) ? near : globe.towerAt(x, y, 4);
  if (hit) { buzz(); if (hit.k) visit(hit.k, hit.i); else { closeCard(); go(hit.lat, hit.lon, 7.5); } return; }
  if (code) { buzz(); nation(code); } else closeCard();
}
/** Towers: the largest power plants and the chip cities; another kind on its own shows how much of it stands in each area. */
function raise(grow = true) {
  if (!globe) return; const on = KINDS.filter((k) => S.on[k]), list = [], seen = (q) => S.t >= LAST || q <= S.t, own = on.includes('plant') || on.includes('fab'), { plant, fab } = S.data;
  if (S.on.plant && plant) for (let i = 0; i < plant.n && plant.w[i] >= 1000; i++) { const r = plant.info[i]; if (!r[9] && seen(plant.q[i])) list.push({ v: vec(r[0], r[1]), h: 0.3 * Math.sqrt(plant.w[i] / 22500), c: FUELC[r[3]], k: 'plant', i }); }
  if (S.on.fab && fab) for (let i = 0; i < fab.n; i++) if (seen(fab.q[i])) list.push({ v: vec(fab.info[i].lat, fab.info[i].lon), h: 0.05 + 0.028 * Math.sqrt(fab.w[i]), c: COLOR.fab, k: 'fab', i });
  if (!own) for (const k of on) list.push(...cells(k));
  list.sort((a, b) => a.v[0] - b.v[0]); globe.build(list, grow); $('tall').textContent = t(own ? 'tallMw' : 'tallN');
}
function cells(k) {
  const d = k === 'roof' ? S.layer.roof?.set : S.data[k]; if (!d) return []; const step = GRID / 240, sum = new Map(), all = new Map();
  for (let i = 0; i < d.n; i++) { const key = Math.floor(d.x[i] / step) * 512 + Math.floor(d.y[i] / step), v = k === 'solar' ? hectares(d.s[i]) : k === 'roof' ? 2 ** ((d.s[i] - 1) / 14) : 1; all.set(key, (all.get(key) || 0) + v); if (S.t >= LAST || !d.q || d.q[i] <= S.t) sum.set(key, (sum.get(key) || 0) + v); }
  let top = 1; all.forEach((v) => { if (v > top) top = v; });
  return [...sum].sort((a, b) => b[1] - a[1]).slice(0, 1400).map(([key, v]) => { const lon = lonOf((Math.floor(key / 512) + 0.5) * step), lat = latOf(((key % 512) + 0.5) * step); return { v: vec(lat, lon), h: 0.012 + 0.32 * (v / top) ** 0.6, c: COLOR[k], lat, lon }; });
}

const lerp = (z, stops) => { for (let i = 1; i < stops.length; i++) if (z <= stops[i][0]) { const [a, b] = [stops[i - 1], stops[i]], f = Math.max(0, (z - a[0]) / (b[0] - a[0])); return a[1] + (b[1] - a[1]) * f; } return stops.at(-1)[1]; };
const LOOK = {
  solar: (z) => (z > 13.5 ? null : { base: lerp(z, [[2, 2.2], [6, 4], [10, 7], [14, 10]]), alpha: lerp(z, [[2, 0.2], [4, 0.36], [6, 0.7], [8, 0.95]]), grow: 1.5 }),
  onshore: (z) => ({ base: lerp(z, [[2, 1.7], [6, 3], [10, 6], [14, 13], [17, 22]]), alpha: lerp(z, [[2, 0.07], [4, 0.16], [6, 0.45], [8, 0.9]]) }),
  offshore: (z) => ({ base: lerp(z, [[2, 3.2], [6, 4.5], [10, 7], [14, 13], [17, 22]]), alpha: lerp(z, [[2, 0.6], [6, 0.9]]) }),
  plant: (z) => ({ base: lerp(z, [[2, 2], [6, 3.6], [10, 7], [14, 13]]), alpha: lerp(z, [[2, 0.34], [5, 0.62], [8, 0.95]]), grow: 1.6 }),
  fab: (z) => ({ base: lerp(z, [[2, 8], [5, 13], [8.9, 16], [12, 9]]), alpha: z >= 9 ? 0.4 : 0.95, grow: 1.4 }),
  tech: (z) => ({ base: lerp(z, [[2, 3], [6, 5], [10, 8], [14, 13]]), alpha: lerp(z, [[2, 0.6], [6, 0.9]]) }),
  dc: (z) => ({ base: lerp(z, [[2, 2], [6, 3.6], [10, 7], [14, 13]]), alpha: lerp(z, [[2, 0.3], [6, 0.8], [8, 0.95]]) }),
  roofGrid: (z) => (z >= 8 ? null : { base: lerp(z, [[2, 1.8], [5, 3], [8, 8]]), alpha: lerp(z, [[2, 0.16], [5, 0.36], [8, 0.5]]), grow: 1 }),
  roofTile: (z) => (z < 8 ? null : { base: lerp(z, [[8, 1.7], [9, 2.3], [12, 5], [15, 10], [18, 22]]), alpha: lerp(z, [[8, 0.35], [10, 0.7], [12, 0.95]]) }),
};

// ---------- detail that loads as you move in ----------
const tileList = (z) => { const b = map.getBounds(), n = 2 ** z, out = []; const x0 = Math.floor(xOf(b.getWest()) / GRID * n), x1 = Math.floor(xOf(b.getEast()) / GRID * n), y0 = Math.floor(yOf(Math.min(85, b.getNorth())) / GRID * n), y1 = Math.floor(yOf(Math.max(-85, b.getSouth())) / GRID * n); for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(`${((x % n) + n) % n}-${y}`); return out; };
async function detail() {
  const z = map.getZoom();
  if (S.satBy === 'auto') base(z >= 12);
  if (!glow) return;
  const jobs = [];
  if (z >= 8 && S.on.roof) for (const k of tileList(8)) if (S.roofIndex.has(k) && !S.tiles.has(k)) {
    S.tiles.set(k, null); const [x, y] = k.split('-').map(Number);
    jobs.push(loadRoofTile(x, y).then((d) => { const l = glow.add(d, COLOR.roof, LOOK.roofTile); l.visible = S.on.roof; S.tiles.set(k, l); }).catch(() => S.tiles.delete(k)));
  }
  if (z >= 10.5) for (const k of tileList(7)) if (S.panelIndex.has(k) && !glow.lines.has(k)) {
    const [x, y] = k.split('-').map(Number), hold = { n: 0, p: new Float32Array(0), q: new Float32Array(0), buf: [null, null] }; glow.lines.set(k, hold);
    jobs.push(loadPanels(x, y).then((d) => { glow.uploadLine(d); glow.lines.set(k, d); glow.soon(); }).catch(() => glow.lines.delete(k)));
  }
  // Old tiles go when many have piled up.
  if (S.tiles.size > 60) { const seen = new Set(tileList(8)); for (const [k, l] of S.tiles) if (l && !seen.has(k)) { glow.remove(l); S.tiles.delete(k); } }
  await Promise.all(jobs);
}
map.on('moveend zoomend', detail);
map.on('zoomstart', () => document.body.classList.add('zooming')); map.on('zoomend moveend', () => document.body.classList.remove('zooming')); // Leaflet would blow the ring up on the way down
map.on('movestart zoomstart', () => glow?.move(true)); map.on('moveend', () => { if (!playing) glow?.move(false); });

// ---------- numbers ----------
function countAt(k, q) {
  if (k === 'roof') return S.roofTotal;
  const d = S.data[k]; if (!d) return 0;
  d.cum ||= (() => { const c = new Uint32Array(LAST + 1); for (let i = 0; i < d.n; i++) c[Math.min(LAST, d.q[i])]++; for (let i = 1; i <= LAST; i++) c[i] += c[i - 1]; return c; })();
  return d.cum[Math.min(LAST, Math.floor(q))];
}
function pop(e) { if (!calm) e.animate?.([{ transform: 'scale(1.09)', filter: 'brightness(1.5)' }, { transform: 'none', filter: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' }); }
function numbers() {
  { const n = KINDS.filter((k) => S.on[k]).length; $('tabKind').textContent = n === KINDS.length ? t('tabKind') : `${t('tabKind')} ${n}/${KINDS.length}`; }
  const on = KINDS.filter((k) => S.on[k]);
  $('num').textContent = num(on.reduce((n, k) => n + countAt(k, S.t), 0)); $('numL').textContent = on.length === 1 ? t(on[0]) : t('all');
  $('dock').querySelectorAll('[data-k]').forEach((b) => { const k = b.dataset.k, every = k === 'every'; if (!every) b.querySelector('i').textContent = num(countAt(k, S.t)); b.setAttribute('aria-pressed', every ? on.length === KINDS.length : S.on[k]); });
  $('when').textContent = S.t >= LAST ? t('now') : S.t < 1 ? t('before') : String(quarter(Math.floor(S.t)).year);
  $('time').style.setProperty('--p', `${(S.t / LAST) * 100}%`); $('time').setAttribute('aria-valuetext', $('when').textContent);
}
function setTime(q, flash = 0) { const step = Math.floor(q) !== Math.floor(S.t); S.t = q; if (globe) { globe.t = q >= LAST ? 99 : q; globe.flash = flash; if (step) raise(false); globe.wake(); } if (glow) { glow.t = q >= LAST ? 99 : q; glow.flash = flash; glow.soon(); } $('time').value = Math.round(q); numbers(); }

let playing = 0;
function play(on = !playing) {
  document.body.classList.toggle('playing', on); glow?.move(on);
  cancelAnimationFrame(playing); playing = 0;
  $('playIcon').setAttribute('d', on ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4v16l13-8z'); $('play').querySelector('.sr').textContent = t(on ? 'pause' : 'play');
  if (!on) { setTime(Math.round(S.t)); return; }
  let q = S.t >= LAST ? 0 : S.t, last = performance.now();
  const step = (now) => { q += Math.min(100, now - last) / 330; last = now; if (q >= LAST) { play(false); setTime(LAST); return; } setTime(q, 1); playing = requestAnimationFrame(step); };
  playing = requestAnimationFrame(step);
}
$('play').addEventListener('click', () => play());
$('time').addEventListener('input', (e) => { if (playing) play(false); setTime(Number(e.target.value)); });

// ---------- layer buttons ----------
$('dock').addEventListener('click', (e) => {
  const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
  const only = KINDS.every((x) => S.on[x]); // the first press on a full map isolates that kind
  if (k === 'every') for (const x of KINDS) S.on[x] = true;
  else for (const x of KINDS) S.on[x] = only ? x === k : x === k ? !S.on[x] : S.on[x];
  if (!KINDS.some((x) => S.on[x])) for (const x of KINDS) S.on[x] = true;
  if (only && k !== 'every' && (saved.told || 0) < 3) { saved.told = (saved.told || 0) + 1; keep({ told: saved.told }); say(t('onlyT', { k: t(k) })); }
  showLayers(); keep({ on: S.on }); detail(); buzz(); pop($('num'));
});
// ---------- the panel's three pages ----------
function tab(k, by) {
  for (const x of ['go', 'kind', 'time']) { const on = x === k, id = x[0].toUpperCase() + x.slice(1); $(`tab${id}`).setAttribute('aria-selected', on); $(`tab${id}`).tabIndex = on ? 0 : -1; $(`pane${id}`).hidden = !on; $(`pane${id}`).classList.remove('in'); }
  roomAt = -1e9; globe?.wake(); if (!by) return; keep({ tab: k }); buzz();
  if (k !== 'time') { if (playing) play(false); if (S.t < LAST) setTime(LAST); } // the past belongs to its own page
  if ($('dock').classList.contains('folded')) fold(false); $(`pane${k[0].toUpperCase()}${k.slice(1)}`).classList.add('in');
}
$('tabs').addEventListener('click', (e) => { const k = e.target.closest('[data-tab]')?.dataset.tab; if (k) tab(k, true); });
$('tabs').addEventListener('keydown', (e) => { const l = ['go', 'kind', 'time'], i = l.indexOf(document.activeElement.dataset.tab), d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d && i >= 0) { e.preventDefault(); const k = l[(i + d + 3) % 3]; tab(k, true); $('tabs').querySelector(`[data-tab=${k}]`).focus(); } });
function showLayers() {
  for (const k of KINDS) if (S.layer[k]) S.layer[k].visible = S.on[k];
  S.tiles.forEach((l) => { if (l) l.visible = S.on.roof; }); publicRoofs(); fabMarks(); if (globe) { for (const k of KINDS) { const l = globe.layers.get(k); if (l) l.visible = S.on[k]; } raise(); } if (glow) { glow.showLines = S.on.solar; glow.soon(); } numbers();
}

// ---------- card ----------
const mark = L.circleMarker([0, 0], { radius: 15, color: '#fff', weight: 2.5, fill: false, interactive: false });
let ring = null;
function openCard(html, from) {
  endTour();  $('sug').hidden = true; if (!history.state?.card) history.pushState({ card: 1 }, '', location.href); // the phone's back button closes the card, not the site
  $('cardBody').innerHTML = html; $('card').hidden = false; document.body.classList.add('has-card'); $('card').scrollTop = 0; $('card').focus({ preventScroll: true }); openCard.from = from || document.activeElement; }
addEventListener('popstate', () => { if (tour) endTour(true); if (!$('card').hidden) dropCard(); });
/** Closes for good. dropCard only clears it, for when another card follows at once. */
function closeCard() { if ($('card').hidden) { dropCard(); return; } dropCard(); if (history.state?.card) history.back(); }
function dropCard() { $('card').hidden = true; $('card').style.transform = ''; document.body.classList.remove('has-card'); mark.remove(); ring?.remove(); ring = null; S.pick = null; S.nation = ''; S.versus = ''; if (globe) { globe.choose(''); globe.own = false; } }
$('cardX').addEventListener('click', closeCard);
// Pull the card down to put it away.
let pull = null;
$('card').addEventListener('touchstart', (e) => { pull = shape() !== 'wide' && $('card').scrollTop <= 0 && e.touches.length === 1 ? { y: e.touches[0].clientY, d: 0 } : null; }, { passive: true });
$('card').addEventListener('touchmove', (e) => { if (!pull) return; pull.d = e.touches[0].clientY - pull.y; if (pull.d < 0) { pull = null; $('card').style.transform = ''; return; } $('card').style.transition = 'none'; $('card').style.transform = `translateY(${pull.d}px)`; }, { passive: true });
const letGo = () => { if (!pull) return; const far = pull.d > 90; pull = null; $('card').style.transition = 'transform .22s ease'; if (!far) { $('card').style.transform = ''; return; } $('card').style.transform = 'translateY(110%)'; setTimeout(() => { closeCard(); $('card').style.transition = ''; }, calm ? 0 : 200); };
$('card').addEventListener('touchend', letGo); $('card').addEventListener('touchcancel', letGo);
$('cardBody').addEventListener('click', async (e) => {
  if (!e.target.closest('.share')) return;
  const p = S.pick, z = Math.max(4, map.getZoom()), c = p ? { lat: p.lat, lng: p.lon } : map.getCenter(), url = S.versus ? `${location.origin}${location.pathname}#vs=${S.versus}` : S.nation ? `${location.origin}${location.pathname}#country=${S.nation}` : `${location.origin}${location.pathname}#${c.lat.toFixed(5)},${c.lng.toFixed(5)},${z}${p ? ',p' : ''}`, title = $('cardBody').querySelector('h2').textContent;
  try { if (navigator.share) await navigator.share({ title: `GridSight · ${title}`, url }); else { await navigator.clipboard.writeText(url); toast('copied'); } } catch (err) { if (err?.name !== 'AbortError') toast('copyFail'); }
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('menu').hidden = true; endTour(); closeCard(); } });
const row = (k, v, small) => `<div class="row"><dt>${esc(k)}</dt><dd>${v}${small ? `<small>${esc(small)}</small>` : ''}</dd></div>`;
const homes = (mw, k) => round(mw * (k === 'solar' ? 1400 : k === 'offshore' ? 3700 : 2400) / 3.6); // yearly MWh per MW over a home's 3.6 MWh

function pickAt(ll) {
  const z = map.getZoom(), lat = ll.lat, cx = xOf(((ll.lng + 540) % 360) - 180), cy = yOf(lat), perPx = GRID / (256 * 2 ** z); let best = (24 * perPx) ** 2, hit = null;
  const scan = (d, k) => { for (let i = 0; i < d.n; i++) { if (d.q && S.t < LAST && d.q[i] > S.t) continue; const dx = d.x[i] - cx, dy = d.y[i] - cy; let r = dx * dx + dy * dy; if (k === 'solar') { const size = Math.sqrt(hectares(d.s[i]) * 1e4 / Math.PI) / metresPerUnit(lat); r = Math.max(0, Math.sqrt(r) - size) ** 2; } if (r < best) { best = r; hit = { k, i, d }; } } };
  for (const k of ['onshore', 'offshore', 'dc', 'tech', 'plant', 'fab', 'solar']) if (S.on[k] && S.data[k]) scan(S.data[k], k);
  if (S.on.roof && z >= 9) S.tiles.forEach((l) => l && scan(l.set, 'roof'));
  return hit && { k: hit.k, i: hit.i, d: hit.d, lon: lonOf(hit.d.x[hit.i]), lat: latOf(hit.d.y[hit.i]) };
}
function watchLink(p, ha) {
  const q = p.d.q[p.i], { year } = quarter(q), side = Math.min(12, Math.max(2, Math.sqrt(ha / 100) * 1.8)) / 2, dLat = side / 111.32, dLon = dLat / Math.cos(p.lat * Math.PI / 180);
  const from = q <= 0 ? '2017-06-01' : `${Math.max(2017, year - 1)}-06-01`, now = new Date(); now.setMonth(5, 15); if (now > new Date()) now.setFullYear(now.getFullYear() - 1);
  return `watch.html#analyze?bbox=${[p.lon - dLon, p.lat - dLat, p.lon + dLon, p.lat + dLat].map((v) => v.toFixed(5)).join(',')}&b=${from}&a=${now.toISOString().slice(0, 10)}&go=1`;
}
function show(p) {
  if (p.k === 'fab') { city(p); return; }
  S.pick = p; ring?.remove(); ring = null; mark.setLatLng([p.lat, p.lon]).addTo(map);
  const g = `<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/@${p.lat.toFixed(6)},${p.lon.toFixed(6)},${p.k === 'roof' ? 20 : p.k === 'offshore' ? 14 : 17}z/data=!3m1!1e3">${esc(t('google'))}</a>`;
  let rows = '', acts = g, title = t(`c_${p.k}`), tint = css(p.k);
  if (p.k === 'plant') {
    const [, , mw, fuel, code, year, , , , state] = p.d.info[p.i]; title = plantName(p.d.info[p.i]); tint = fuelCss(fuel);
    rows = (state ? `<p class="warn">${esc(t(state === 1 ? 'shut' : 'unsure'))}</p>` : '') + row(t('fuel'), esc(t(FUEL[fuel]))) + row(t('power'), mw ? `${num(mw, mw < 10 ? 1 : 0)} MW` : esc(t('noYear'))) + row(t('built'), year || esc(t('noYear'))) + row(t('country'), `<button type="button" class="link" data-nation="${esc(code)}">${esc(place(code))}</button>`) + `<p class="fine">${esc(t('plantNote'))}</p>`;
  } else if (p.k === 'tech') {
    const [, , name, en, type, code] = p.d.info[p.i]; title = techName(p.d.info[p.i]);
    rows = row(t(type === 5 ? 'does' : 'makes'), esc(t(`mk${type}`))) + (code ? row(t('country'), `<button type="button" class="link" data-nation="${esc(code)}">${esc(place(code))}</button>`) : '') + `<p class="fine">${esc(t('dcNote'))}</p>`;
  } else if (p.k === 'dc') {
    const [, , name, by, code] = p.d.info[p.i]; title = name || title;
    rows = (by ? row(t('operator'), esc(by)) : '') + (code ? row(t('country'), esc(place(code))) : '') + `<p class="fine">${esc(t('dcNote'))}</p>`;
  } else if (p.k === 'roof') rows = `<p>${esc(t('roofNote'))}</p>`;
  else {
    const code = S.countries[p.d.c[p.i]], ha = p.k === 'solar' ? hectares(p.d.s[p.i]) : 0, mw = p.k === 'solar' ? ha * POWER.solar : POWER[p.k];
    if (ha) rows += row(t('size'), `${num(round(ha))} ${esc(t('ha'))}`, t('pitches', { n: num(round(ha / 0.714)) }));
    rows += row(t('power'), esc(t('mw', { n: num(mw < 10 ? mw : round(mw), 1) })), t('homes', { n: num(homes(mw, p.k)) }));
    rows += row(t('built'), esc(p.d.q[p.i] <= 0 ? t('since') : t('around', { d: when(p.d.q[p.i]) })));
    if (code) rows += row(t('country'), code.length === 2 ? `<button type="button" class="link" data-nation="${esc(code)}">${esc(place(code))}</button>` : esc(place(code)));
    if (!ha) rows += row(t('cluster'), esc(t('turb', { n: num(nearby(p.d, p.lon, p.lat, 5).n) })));
    if (ha) acts = `<a class="btn main" href="${esc(watchLink(p, ha))}">${esc(t('grew'))}</a>` + g;
  }
  openCard(`<h2 style="--c:${tint}">${esc(title)}</h2><dl>${rows}</dl><div class="acts">${acts}<button type="button" class="btn share">${esc(t('share'))}</button></div>`);
}
map.on('click', (e) => { if (tour) return;
  $('menu').hidden = true; $('menuBtn').setAttribute('aria-expanded', false);
  if (!$('sug').hidden) { $('sug').hidden = true; return; }
  const p = pickAt(e.latlng);
  if (!p) { closeCard(); return; }
  if (map.getZoom() < 9) map.flyTo([p.lat, p.lon], p.k === 'fab' ? 10 : 12.5, { duration: calm ? 0 : 1.6 });
  show(p);
});

// ---------- near a place ----------
const homeSub = () => { $('nearBtnS').textContent = S.home ? t('nearHome', { n: S.home.n || t('home') }) : t('nearS'); };
async function around(lat, lon, title, km = S.km || 10) {
  S.km = km; dropCard(); if (globe?.on && !await dive(lat, lon)) return;
  ring = L.circle([lat, lon], { radius: km * 1000, color: '#fff', weight: 1.5, dashArray: '3 7', fill: false, interactive: false }).addTo(map);
  map.fitBounds(ring.getBounds(), { paddingTopLeft: [shape() === 'low' ? 380 : 10, shape() === 'low' ? 10 : 70], paddingBottomRight: [10, shape() === 'tall' ? Math.min(330, innerHeight * 0.45) : 10], animate: false });
  await Promise.all([ready, more, detail()]); await detail();
  const list = KINDS.map((k) => {
    if (k === 'roof') { let n = 0, at = null; S.tiles.forEach((l) => { if (!l) return; const r = nearby(l.set, lon, lat, km); n += r.n; if (r.km != null && (!at || r.km < at.km)) at = { km: r.km, set: l.set, i: r.at }; }); return { k, n, near: at }; }
    const d = S.data[k]; if (!d) return { k, n: 0 }; const r = nearby(d, lon, lat, km); if (k === 'fab') { const m = r.at < 0 ? 0 : [...d.info].reduce((n, c) => n + (map.distance([lat, lon], [c.lat, c.lon]) <= km * 1000 ? c.list.length : 0), 0); return { k, n: m, near: r.at < 0 ? null : { km: r.km, set: d, i: r.at } }; } return { k, n: r.n, near: r.at < 0 ? null : { km: r.km, set: d, i: r.at } };
  });
  openCard(`<h2>${esc(title || t('near'))}</h2><p class="lead">${t('nearSum', { k: km, n: `<b>${num(list.reduce((n, x) => n + x.n, 0))}</b>` })}</p><div class="seg three" role="group">${[5, 10, 30].map((x) => `<button type="button" data-km="${x}" aria-pressed="${x === km}" style="--c:#5ee0a0">${esc(t('km', { n: x }))}</button>`).join('')}</div><ul class="near">${list.map((x, i) => `<li><button type="button" data-n="${i}" ${x.near ? '' : 'disabled'} style="--c:${css(x.k)}"><b>${num(x.n)}</b><span>${esc(t(x.k))}<small>${x.near ? `${esc(t('nearest'))} ${esc(t('km', { n: num(x.near.km, x.near.km < 10 ? 1 : 0) }))}` : esc(t('none'))}</small></span></button></li>`).join('')}</ul><p class="fine">${esc(t('nearNote'))} <a href="https://www.openstreetmap.org/edit#map=19/${lat.toFixed(5)}/${lon.toFixed(5)}" target="_blank" rel="noopener">${esc(t('addRoof'))}</a></p>`);
  S.near = list; const isHome = S.home && Math.abs(S.home.lat - lat) < 1e-4 && Math.abs(S.home.lon - lon) < 1e-4, acts = document.createElement('div'); acts.className = 'acts';
  acts.innerHTML = `<button type="button" class="btn" data-home>${esc(t(isHome ? 'forget' : 'keepHome'))}</button>${isHome ? `<button type="button" class="btn" data-here>${esc(t('here'))}</button>` : ''}`; $('cardBody').querySelector('.three').after(acts);
  acts.querySelector('[data-home]').addEventListener('click', () => { S.home = isHome ? null : { lat, lon, n: title || '' }; keep({ home: S.home }); homeSub(); say(t(isHome ? 'forgot' : 'kept')); around(lat, lon, title, km); }); acts.querySelector('[data-here]')?.addEventListener('click', locate);
  $('cardBody').querySelectorAll('[data-km]').forEach((b) => b.addEventListener('click', () => around(lat, lon, title, Number(b.dataset.km))));
  $('cardBody').querySelectorAll('[data-n]').forEach((b) => b.addEventListener('click', () => { const x = list[b.dataset.n], p = { k: x.k, d: x.near.set, i: x.near.i }; p.lon = lonOf(p.d.x[p.i]); p.lat = latOf(p.d.y[p.i]); if (!S.on[p.k]) { S.on[p.k] = true; showLayers(); } go(p.lat, p.lon, p.k === 'roof' ? 18 : p.k === 'fab' ? 11 : 15); show(p); }));
}
/** Shows an area in the part of the screen the open card leaves free. */
function frame(box, maxZoom) {
  const { x: w, y: h } = map.getSize(), small = shape() === 'tall', low = shape() === 'low', left = small ? 20 : low ? 385 : 440, top = low ? 15 : 80, right = 20, bottom = low ? 15 : small ? Math.min($('card').offsetHeight + 20, h * 0.62) : Math.min(240, h * 0.35);
  const free = L.point(Math.max(60, w - left - right), Math.max(60, h - top - bottom)), a = map.project(box.getNorthWest(), 0), b = map.project(box.getSouthEast(), 0);
  const z = Math.max(2, Math.min(maxZoom, Math.floor(2 * Math.log2(Math.min(free.x / Math.max(1e-6, b.x - a.x), free.y / Math.max(1e-6, b.y - a.y)))) / 2));
  if (globe && (globe.on || (!S.flat && z < DIVE))) { const m = map.unproject(a.add(b).divideBy(2), 0); go(m.lat, m.lng, Math.min(4.2, z)); return; } // a whole country looks best on the globe
  const c = map.unproject(map.project(map.unproject(a.add(b).divideBy(2), 0), z).add([(right - left) / 2, (bottom - top) / 2]), z); go(c.lat, c.lng, z);
}
function go(lat, lon, z) {
  if (globe && !S.flat && z < DIVE) { if (!globe.on) { const c = map.getCenter(); space({ lat: c.lat, lng: c.lng, zoom: Math.min(6, map.getZoom()) }); } globe.turn(lat, lon, z); return; }
  const on = () => (calm ? map.setView([lat, lon], z) : map.flyTo([lat, lon], z, { duration: 1.6 }));
  if (globe?.on) dive(lat, lon).then((ok) => ok && on()); else on();
}
$('nearBtn').addEventListener('click', () => { if (S.home) around(S.home.lat, S.home.lon, S.home.n || t('home')); else locate(); });
function locate() {
  if (!navigator.geolocation) { toast('noLoc'); return; }
  $('nearBtn').classList.add('busy');
  navigator.geolocation.getCurrentPosition((p) => { $('nearBtn').classList.remove('busy'); around(p.coords.latitude, p.coords.longitude); }, () => { $('nearBtn').classList.remove('busy'); toast('noLoc'); $('q').focus(); }, { timeout: 12000, maximumAge: 6e5 });
}
// Countries answer at once from the map's own data; places follow from the geocoder.
let sugT = 0, sugCtl = null, sug = [];
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/臺/g, '台');
/** Before a word is typed: what was looked for last, and things worth a look. */
function picks() {
  const fab = S.data.fab, plant = S.data.plant, land = home2(), out = (saved.recent || []).map((n) => ({ name: n, detail: t('recent'), open: () => { $('q').value = n; $('q').focus(); $('q').dispatchEvent(new Event('input')); } }));
  const make = (n) => { const f = fab?.info.flatMap((c) => c.list).find((x) => x[0] === n); if (f) out.push({ name: maker(f), detail: t('seeAll'), open: () => company(n) }); };
  make('TSMC'); if (land) out.push({ name: place(land), detail: t('seeLand'), code: land }); make('Samsung'); if (plant) out.push({ name: plantName(plant.info[0]), detail: t('seeTop'), open: () => visit('plant', 0) });
  sug = out.slice(0, 6); drawSug(); if (sug.length) $('sug').insertAdjacentHTML('afterbegin', `<li class="sugH">${esc(t('tryIt'))}</li>`);
}
/** The reader's own country, as far as the browser says. */
const home2 = () => { const c = (/-(\w\w)$/.exec(navigator.language || '') || [])[1]?.toUpperCase(); return c && S.countries.includes(c) ? c : ''; };
$('q').addEventListener('focus', () => { if (!$('q').value.trim()) picks(); });
$('askBtn').addEventListener('click', () => { $('q').value = ''; $('q').focus(); picks(); });
addEventListener('pointerdown', (e) => { if (!$('sug').hidden && !e.target.closest('header, #askBtn')) $('sug').hidden = true; });
function drawSug() { $('sug').innerHTML = sug.map((x, i) => `<li><button type="button" data-i="${i}"><b>${esc(x.name)}</b>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</button></li>`).join(''); $('sug').hidden = !sug.length; }
$('q').addEventListener('input', () => {
  const q = $('q').value.trim(); clearTimeout(sugT); sugCtl?.abort(); if (!q) { picks(); return; }
  const own = q ? [...new Set(S.countries)].filter((c) => c.length === 2 && plain(place(c)).startsWith(plain(q))).slice(0, 3).map((c) => ({ name: place(c), detail: t('country'), code: c })) : [];
  own.push(...known(q)); sug = own; drawSug();
  if (q.length < 2 || /^[-\d.,\s]+$/.test(q)) return;
  sugT = setTimeout(async () => {
    sugCtl = new AbortController();
    try {
      const asks = [...new Set([q, q.replace(/台(?=[北中南東灣])/g, '臺')])], c = map.getCenter();
      const got = await Promise.all(asks.map((x) => fetch(`https://photon.komoot.io/api/?limit=8&lat=${c.lat.toFixed(2)}&lon=${c.lng.toFixed(2)}&q=${encodeURIComponent(x)}`, { signal: sugCtl.signal }).then((r) => r.json())));
      if ($('q').value.trim() !== q || document.activeElement !== $('q')) return;
      sug = [...own, ...rankSuggestions(got.flatMap((j) => j.features || []), q)].slice(0, 8); drawSug();
    } catch { /* the search button still works */ }
  }, 250);
});
$('q').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' && !$('sug').hidden) { e.preventDefault(); $('sug').querySelector('button').focus(); } if (e.key === 'Escape') $('sug').hidden = true; });
$('sug').addEventListener('keydown', (e) => { const li = e.target.closest('li'); if (e.key === 'ArrowDown') { e.preventDefault(); li.nextElementSibling?.firstElementChild.focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); (li.previousElementSibling?.firstElementChild || $('q')).focus(); } if (e.key === 'Escape') { $('sug').hidden = true; $('q').focus(); } });
$('sug').addEventListener('click', (e) => { const x = sug[e.target.closest('button')?.dataset.i]; if (!x) return; if (x.detail !== t('recent')) { saved.recent = [x.name, ...(saved.recent || []).filter((n) => n !== x.name)].slice(0, 2); keep({ recent: saved.recent }); } $('q').value = x.name; $('sug').hidden = true; if (x.detail !== t('recent')) document.activeElement?.blur(); if (x.code) nation(x.code); else if (x.open) x.open(); else around(x.lat, x.lon, x.name); });

// ---------- one country ----------
const NATION = ['solar', 'onshore', 'offshore'], UPTO = { solar: 26, onshore: 26, offshore: 29 }; // the last quarter each source covers
const sums = (k) => (S.sums ||= {})[k] ||= totals(S.data[k], S.countries, UPTO[k]);
/** Years as bars; the last one is lighter because its year is not complete. */
function bars(a, k) {
  const v = []; for (let y = 2017; (y - 2017) * 4 < UPTO[k]; y++) v.push([String(y), a[(y - 2017) * 4]]); v.push([when(UPTO[k]), a[UPTO[k]]]);
  const top = v.at(-1)[1], w = 100 / v.length;
  return `<svg class="bars" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true">${v.map(([, n], i) => { const h = n ? Math.max(1, (n / top) * 33) : 0; return `<rect x="${(i * w + 0.8).toFixed(2)}" y="${(34 - h).toFixed(2)}" width="${(w - 1.6).toFixed(2)}" height="${h.toFixed(2)}" opacity="${i === v.length - 1 ? 0.6 : 1}"/>`; }).join('')}</svg><div class="ends"><span>2017</span><span>${esc(v.at(-1)[0])}</span></div>`;
}
async function nation(code) {
  await Promise.all([ready, more]); if (NATION.some((k) => !S.data[k])) return;
  dropCard(); S.nation = code; globe?.choose(code); if (playing) play(false);
  const big = []; let mwh = 0;
  for (const k of NATION) { const d = S.data[k]; for (let i = 0; i < d.n; i++) if (S.countries[d.c[i]] === code && k === 'solar') big.push(i); }
  if (!reach(code)) { S.nation = ''; toast('notFound'); return; }
  const parts = NATION.map((k) => {
    const all = sums(k), a = all.get(code), now = a?.[UPTO[k]]; if (!now) return '';
    const mw = now * POWER[k], at = [...all.values()].filter((b) => b[UPTO[k]] > now).length + 1, more = now - a[0]; mwh += homes(mw, k);
    return `<section class="nat" style="--c:${css(k)}"><h3>${esc(t(k))}<em>${esc(t('place', { n: at }))}</em></h3><p><b>${num(round(now))}</b> ${esc(t(k === 'solar' ? 'ha' : 'perW'))}${more >= 1 ? `<span>${esc(t('more', { n: num(round(more)) }))}</span>` : ''}</p>${bars(a, k)}</section>`;
  }).join('');
  const others = plantPart(code) + fabPart(code) + techPart(code);
  const d = S.data.solar; big.sort((a, b) => d.s[b] - d.s[a]);
  openCard(`<h2>${esc(place(code))}</h2>${mwh ? `<p>${esc(t('natHomes', { n: num(round(mwh)) }))}</p>` : ''}${vsBtn(code)}${parts}${others}${big.length ? `<h3 class="sub">${esc(t('biggest'))}</h3><ol class="big">${big.slice(0, 5).map((i, n) => `<li><button type="button" data-i="${i}"><em>${n + 1}</em><span>${num(round(hectares(d.s[i])))} ${esc(t('ha'))}<small>${esc(d.q[i] <= 0 ? t('since') : t('around', { d: when(d.q[i]) }))}</small></span><i aria-hidden="true">›</i></button></li>`).join('')}</ol>` : ''}<p class="fine">${esc(t('natNote'))}</p><div class="acts"><button type="button" class="btn share">${esc(t('share'))}</button></div>`);
  $('cardBody').querySelectorAll('.big [data-i]').forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.i), p = { k: 'solar', d, i, lon: lonOf(d.x[i]), lat: latOf(d.y[i]) }; S.nation = ''; if (!S.on.solar) { S.on.solar = true; showLayers(); } go(p.lat, p.lon, 13.5); show(p); }));
  $('cardBody').querySelectorAll('[data-plant]').forEach((b) => b.addEventListener('click', () => visit('plant', Number(b.dataset.plant)))); $('cardBody').querySelectorAll('[data-fab]').forEach((b) => b.addEventListener('click', () => visit('fab', Number(b.dataset.fab))));
  frame(reach(code), 9);
}
/** Where a country's lights are: the middle 96%, so far islands do not pull the view out to sea. */
function reach(code) {
  const xs = [], ys = []; for (const k of [...NATION, 'plant', 'fab']) { const d = S.data[k], c = S.countries.indexOf(code); if (d) for (let i = 0; i < d.n; i++) if (d.c[i] === c) { xs.push(d.x[i]); ys.push(d.y[i]); } }
  if (!xs.length) return null; xs.sort((a, b) => a - b); ys.sort((a, b) => a - b); const at = (v, f) => v[Math.floor((v.length - 1) * f)];
  return L.latLngBounds([[latOf(at(ys, 0.98)), lonOf(at(xs, 0.02))], [latOf(at(ys, 0.02)), lonOf(at(xs, 0.98))]]);
}
// ---------- two countries side by side ----------
/** Everything that is counted evenly enough to compare. Roofs and other technology plants are not. */
function score(k) {
  if (k !== 'plant' && k !== 'fab') return new Map([...sums(k)].map(([c, a]) => [c, a[UPTO[k]]]));
  const m = new Map(), d = S.data[k]; if (d) for (let i = 0; i < d.n; i++) { const c = S.countries[d.c[i]]; if (c) m.set(c, (m.get(c) || 0) + (k === 'plant' ? d.w[i] / 1000 : 1)); } return m;
}
/** Someone worth meeting: the reader's own country, or else the one just ahead in solar power. */
function rival(code) { const own = home2(); if (own && own !== code) return own; const l = [...score('solar')].sort((a, b) => b[1] - a[1]).map(([c]) => c), i = l.indexOf(code); return i > 0 ? l[i - 1] : l.find((c) => c !== code); }
async function versus(a, b, look = a) {
  await Promise.all([ready, more]); if (RANKED.some((k) => !S.data[k])) { toast('offline'); return; }
  const all = RANKED.map((k) => [k, score(k)]), codes = [...new Set(all.flatMap(([, m]) => [...m.keys()]))].filter((c) => c.length === 2); b ||= rival(a);
  if (a === b || !codes.includes(a) || !codes.includes(b)) { toast('notFound'); return; }
  dropCard(); if (playing) play(false); globe?.choose(look); const wins = { [a]: 0, [b]: 0 };
  const rows = all.map(([k, m]) => {
    const x = m.get(a) || 0, y = m.get(b) || 0, top = Math.max(x, y); if (!top) return ''; const first = x > y ? a : b, times = top / Math.min(x, y), near = times < 1.05; if (!near) wins[first]++;
    const say = near ? t('vsEven') : t(times === Infinity ? 'vsOnly' : 'vsTimes', { c: place(first), n: num(times, times < 10 ? 1 : 0) }), show = (v) => num(k === 'fab' || v < 1 && !v ? v : v < 10 && k === 'plant' ? Number(v.toFixed(1)) : round(v), 1);
    const side = (v, other) => `<b class="${v >= other || near ? 'up' : ''}">${show(v)}</b>`, bar = (v) => `<i style="width:${v ? Math.max(2, (v / top) * 100) : 0}%"></i>`;
    return `<section class="duel" style="--c:${css(k)}"><p>${side(x, y)}<span>${esc(t(k))}<small>${esc(k === 'plant' ? 'GW' : t(k === 'solar' ? 'ha' : k === 'fab' ? 'perF' : 'perW'))}</small></span>${side(y, x)}</p><div aria-hidden="true"><u class="${x >= y ? 'up' : ''}">${bar(x)}</u><u class="${y >= x ? 'up' : ''}">${bar(y)}</u></div><em>${esc(say)}</em></section>`;
  }).join('');
  const names = codes.map((c) => [c, place(c)]).sort((p, q) => p[1].localeCompare(q[1], loc())), pick = (id, now, no) => `<select id="${id}" aria-label="${esc(t('country'))}">${names.filter(([c]) => c !== no).map(([c, n]) => `<option value="${c}"${c === now ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  const lead = wins[a] === wins[b] ? t('vsTie') : t('vsLead', { c: `<b>${esc(place(wins[a] > wins[b] ? a : b))}</b>`, n: `<b>${Math.max(wins[a], wins[b])}</b>` });
  openCard(`<h2>${esc(t('vs'))}</h2><div class="pair">${pick('vsA', a, b)}<button type="button" id="vsSwap" aria-label="${esc(t('vsSwap'))}">⇄</button>${pick('vsB', b, a)}</div><p class="lead">${lead}</p>${rows}<p class="fine">${esc(t('vsNote'))}</p><div class="acts"><button type="button" class="btn" data-nation="${a}">${esc(t('vsSee', { c: place(a) }))}</button><button type="button" class="btn" data-nation="${b}">${esc(t('vsSee', { c: place(b) }))}</button><button type="button" class="btn main share">${esc(t('share'))}</button></div>`);
  S.versus = `${a},${b}`; $('vsA').addEventListener('change', (e) => versus(e.target.value, b)); $('vsB').addEventListener('change', (e) => versus(a, e.target.value, e.target.value)); $('vsSwap').addEventListener('click', () => versus(b, a));
  frame(reach(look), 9);
}
$('cardBody').addEventListener('click', (e) => { const b = e.target.closest('[data-vs]'); if (b) versus(b.dataset.vs); });
const vsBtn = (code) => `<button type="button" class="btn vs" data-vs="${code}"><i aria-hidden="true">⇄</i>${esc(t('vsWith'))}</button>`;
$('cardBody').addEventListener('click', (e) => { const b = e.target.closest('[data-nation]'); if (b) nation(b.dataset.nation); });

$('find').addEventListener('submit', async (e) => {
  e.preventDefault(); clearTimeout(sugT); sugCtl?.abort(); sug = []; $('sug').hidden = true; const q = $('q').value.trim(); if (!q) { $('q').focus(); return; }
  const m = /^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/.exec(q); $('q').blur();
  if (m && Math.abs(m[1]) <= 85 && Math.abs(m[2]) <= 180) { around(Number(m[1]), Number(m[2]), q); return; }
  try {
    const j = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=${loc()}&q=${encodeURIComponent(q)}`)).json();
    if (!j[0]) { toast('notFound'); return; }
    const b = j[0].boundingbox.map(Number), name = j[0].display_name.split(',')[0];
    if (b[1] - b[0] > 1.2) { closeCard(); map.fitBounds([[b[0], b[2]], [b[1], b[3]]], { paddingBottomRight: [0, 160] }); } else around(Number(j[0].lat), Number(j[0].lon), name);
  } catch { toast('notFound'); }
});

// ---------- power plants, chip plants ----------
// The name on the ground where the reader can read it, otherwise the English one.
// Korean names only help those who read them; an English one is better where there is one.
const techName = ([, , name, en]) => (en && (/[\uac00-\ud7af]/.test(name) || (lang !== 'zh' && lang !== 'ja')) ? en : name);
const EAST = { zh: ['TW', 'CN', 'HK', 'MO', 'JP'], ja: ['JP', 'TW', 'CN'] };
const plantName = (r) => (lang === 'zh' && r[8]) || (EAST[lang]?.includes(r[4]) && r[6]) || (!/[a-z]{3}/i.test(r[6]) && r[7]) || r[6] || r[7] || t('unnamed', { f: t(FUEL[r[3]]) });
const cityName = (c) => (lang === 'zh' && c.zh) || c.name;
const maker = (f) => (lang === 'zh' && f[1]) || f[0];
const siteName = (f) => (f[3] && (lang === 'ja' || lang === 'zh' && !/[\u3040-\u30ff]/.test(f[3])) ? f[3] : f[2]);
function visit(k, i) {
  const d = S.data[k], p = { k, d, i, lon: lonOf(d.x[i]), lat: latOf(d.y[i]) }; S.nation = ''; if (!S.on[k]) { S.on[k] = true; showLayers(); }
  show(p); const z = k === 'fab' ? 10 : 14, c = map.unproject(map.project([p.lat, p.lon], z).add(aside()), z);
  go(c.lat, c.lng, z);
}
const fabLine = (f, where, own) => { const bits = [t(`ty${f[4]}`), f[7] && `${f[7]} nm`, f[8] && t('inch', { n: Math.round(f[8] / 25) })].filter(Boolean).join(' · '); return `<li><a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${f[0]} ${f[2]} ${where}`)}"><b>${esc(own ? siteName(f) : maker(f))}</b>${own ? '' : `<small>${esc(siteName(f))}</small>`}<small>${esc(bits)}</small><em class="st${f[5]}">${esc(f[5] ? `${t(`st${f[5]}`)}${f[6] ? ` ${f[6]}` : ''}` : f[6] || t('st0'))}</em></a></li>`; };
const credit = () => `<p class="fine">${esc(t('fabNote'))} <a href="https://www.xsciens.com/en/semi-fab-map-en/" target="_blank" rel="noopener">Xsciens</a></p>`;
/** All chip plants of one city. The list gives cities, not addresses, so the ring says "around here". */
function city(p) {
  const c = p.d.info[p.i]; mark.remove(); ring?.remove(); ring = L.circle([p.lat, p.lon], { radius: 5000, color: css('fab'), weight: 1.5, dashArray: '3 7', fillOpacity: 0.06, interactive: false }).addTo(map); S.pick = p;
  openCard(`<h2 style="--c:${css('fab')}">${esc(cityName(c))}</h2><p>${esc(t('fabN', { n: c.list.length }))} · <button type="button" class="link" data-nation="${esc(c.cc)}">${esc(place(c.cc))}</button></p><ul class="pubs fabs">${[...c.list].sort((a, b) => a[5] - b[5]).map((f) => fabLine(f, c.name)).join('')}</ul>${c.spots ? `<h3 class="sub">${esc(t('spots'))}</h3><div class="spots">${c.spots.map((x, i) => `<button type="button" data-spot="${i}">${esc(x[2])}</button>`).join('')}</div>` : ''}${credit()}<div class="acts"><button type="button" class="btn share">${esc(t('share'))}</button></div>`);
}
$('cardBody').addEventListener('click', (e) => {
  const b = e.target.closest('[data-spot]'); if (!b || S.pick?.k !== 'fab') return; const x = S.pick.d.info[S.pick.i].spots[b.dataset.spot];
  if (!S.sat) $('satBtn').click(); ring?.remove(); ring = null; mark.setLatLng([x[0], x[1]]).addTo(map); $('cardBody').querySelectorAll('[data-spot]').forEach((y) => y.setAttribute('aria-pressed', y === b));
  if (globe?.on) toMap(x[0], x[1]);
  const z = 15.5, c = map.unproject(map.project([x[0], x[1]], z).add(aside()), z); go(c.lat, c.lng, z);
});
/** One company's plants around the world. */
function company(name) {
  const d = S.data.fab, at = d.info.map((c, i) => ({ c, i, list: c.list.filter((f) => f[0] === name) })).filter((x) => x.list.length).sort((a, b) => b.list.length - a.list.length), first = at[0].list[0];
  dropCard(); for (const k of KINDS) S.on[k] = k === 'fab'; showLayers(); // only the factories, so the company stands out
  openCard(`<h2 style="--c:${css('fab')}">${esc(maker(first))}</h2><p>${esc(t('fabN', { n: at.reduce((n, x) => n + x.list.length, 0) }))}</p>${at.map((x) => `<button type="button" class="where" data-fab="${x.i}"><b>${esc(cityName(x.c))}</b><span>${esc(place(x.c.cc))}</span><i aria-hidden="true">›</i></button><ul class="pubs fabs">${x.list.map((f) => fabLine(f, x.c.name, true)).join('')}</ul>`).join('')}${credit()}`);
  $('cardBody').querySelectorAll('[data-fab]').forEach((b) => b.addEventListener('click', () => visit('fab', Number(b.dataset.fab))));
  // Its home region: the plants within 1,500 km of the city that has the most. The list leads to the rest.
  const home = at.filter((x) => map.distance([x.c.lat, x.c.lon], [at[0].c.lat, at[0].c.lon]) < 1.5e6); frame(L.latLngBounds(home.map((x) => [x.c.lat, x.c.lon])), 7);
}
/** Companies and power plants whose name starts with, or holds, what was typed. */
function known(q) {
  if (q.length < 2) return []; const w = plain(q), out = [], fab = S.data.fab, plant = S.data.plant;
  if (fab) {
    fab.makers ||= [...new Map(fab.info.flatMap((c) => c.list).map((f) => [f[0], f])).values()];
    for (const f of fab.makers) if (plain(f[0]).startsWith(w) || f[1].startsWith(q) || plain(f[0]).includes(` ${w}`)) out.push({ name: maker(f), detail: t('fab'), open: () => company(f[0]) });
  }
  if (plant) { plant.low ||= plant.info.map((r) => plain(`${r[6]}\n${r[7]}\n${r[8]}`)); let n = 0; for (let i = 0; i < plant.n && n < 3; i++) if (plant.low[i].includes(w)) { n++; const r = plant.info[i]; out.push({ name: plantName(r), detail: `${t(FUEL[r[3]])} · ${place(r[4])}`, open: () => visit('plant', i) }); } }
  const tech = S.data.tech; if (tech) { tech.low ||= tech.info.map((r) => plain(`${r[2]}\n${r[3]}`)); let n = 0; for (let i = 0; i < tech.n && n < 4; i++) if (tech.low[i].includes(w)) { n++; out.push({ name: techName(tech.info[i]), detail: `${t(`mk${tech.info[i][4]}`)} · ${place(tech.info[i][5])}`, open: () => visit('tech', i) }); } }
  return out.slice(0, 6);
}
function plantPart(code) {
  const d = S.data.plant; if (!d) return ''; const all = (S.sums ||= {}).plant ||= totals(d, S.countries, LAST), now = all.get(code)?.[LAST]; if (!now) return '';
  const by = FUEL.map(() => 0), mine = []; for (let i = 0; i < d.n; i++) if (S.countries[d.c[i]] === code) { by[d.info[i][3]] += d.w[i]; mine.push(i); }
  const parts = by.map((v, f) => [v, f]).filter(([v]) => v / now >= 0.005).sort((a, b) => b[0] - a[0]);
  return `<section class="nat" style="--c:${css('plant')}"><h3>${esc(t('plant'))}<em>${esc(t('place', { n: [...all.values()].filter((b) => b[LAST] > now).length + 1 }))}</em></h3><p><b>${num(now / 1000, now < 1e4 ? 1 : 0)}</b> GW<span>${esc(t('plantN', { n: num(mine.length) }))}</span></p><div class="mix" aria-hidden="true">${parts.map(([v, f]) => `<i style="flex:${v / now};background:${fuelCss(f)}"></i>`).join('')}</div><ul class="key">${parts.map(([v, f]) => `<li style="--c:${fuelCss(f)}">${esc(t(FUEL[f]))} ${num((v / now) * 100)}%</li>`).join('')}</ul><ol class="big">${mine.slice(0, 5).map((i, n) => { const r = d.info[i]; return `<li><button type="button" data-plant="${i}"><em>${n + 1}</em><span>${esc(plantName(r))}<small>${esc(t(FUEL[r[3]]))} · ${num(r[2])} MW${r[9] ? ` · ${esc(t(r[9] === 1 ? 'shut' : 'unsureS'))}` : ''}</small></span><i aria-hidden="true">›</i></button></li>`; }).join('')}</ol><p class="fine">${esc(t('plantNote'))}</p></section>`;
}
function fabPart(code) {
  const d = S.data.fab; if (!d) return ''; const mine = []; let n = 0; d.info.forEach((c, i) => { if (c.cc === code) { mine.push(i); n += c.list.length; } }); if (!n) return '';
  return `<section class="nat" style="--c:${css('fab')}"><h3>${esc(t('fab'))}<em>${esc(t('fabN', { n }))}</em></h3><ol class="big">${mine.slice(0, 8).map((i) => { const c = d.info[i]; return `<li><button type="button" data-fab="${i}"><em>${c.list.length}</em><span>${esc(cityName(c))}<small>${esc([...new Set(c.list.map(maker))].slice(0, 4).join('、'))}</small></span><i aria-hidden="true">›</i></button></li>`; }).join('')}</ol></section>`;
}
function techPart(code) {
  const d = S.data.tech; if (!d) return ''; const mine = d.info.filter((r) => r[5] === code); if (!mine.length) return '';
  const by = [0, 1, 2, 3, 4, 5].map((k) => [k, mine.filter((r) => r[4] === k).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  return `<section class="nat" style="--c:${css('tech')}"><h3>${esc(t('tech'))}<em>${esc(t('fabN', { n: num(mine.length) }))}</em></h3><ul class="key">${by.map(([k, n]) => `<li style="--c:${css('tech')}">${esc(t(`mk${k}`))} ${num(n)}</li>`).join('')}</ul><button type="button" class="btn only" data-only="tech">${esc(t('only'))}</button></section>`;
}
$('cardBody').addEventListener('click', (e) => { const k = e.target.closest('[data-only]')?.dataset.only; if (!k) return; for (const x of KINDS) S.on[x] = x === k; showLayers(); keep({ on: S.on }); closeCard(); });
const fabLayer = L.layerGroup(); let fabDone = 0;
function fabMarks() {
  if (!S.data.fab || !S.on.fab || map.getZoom() < 9) { fabLayer.remove(); return; }
  if (!fabDone) { fabDone = 1; S.data.fab.info.forEach((c, i) => L.marker([c.lat, c.lon], { keyboard: true, title: cityName(c), icon: L.divIcon({ className: 'pub fabm', html: `<span>${c.list.length}</span>`, iconSize: [44, 44] }) }).on('click', () => { const d = S.data.fab; show({ k: 'fab', d, i, lat: c.lat, lon: c.lon }); }).addTo(fabLayer)); }
  fabLayer.addTo(map);
}
map.on('moveend', fabMarks);

// ---------- public roofs in Taipei: official list, placed only to about a kilometre ----------
const areas = L.layerGroup(), whole = L.layerGroup(); let taipei = null;
async function publicRoofs() {
  const near = map.getZoom() >= 10 && S.on.roof && map.getBounds().pad(0.3).intersects([[24.9, 121.4], [25.25, 121.7]]);
  if (!near) { areas.remove(); whole.remove(); return; }
  if (!taipei) { taipei = []; try { taipei = await (await fetch('data/taipei.json')).json(); } catch { taipei = null; return; }
    L.marker([25.045, 121.545], { keyboard: true, title: t('pubT'), icon: L.divIcon({ className: 'pub all', html: `<span>${num(taipei.reduce((n, x) => n + x[2].length, 0))}</span>`, iconSize: [60, 60] }) }).on('click', () => go(25.045, 121.545, 13)).addTo(whole);
    for (const [lon, lat, list] of taipei) L.marker([lat, lon], { keyboard: true, title: t('pubT'), icon: L.divIcon({ className: 'pub', html: `<span>${list.length}</span>`, iconSize: [44, 44] }) }).on('click', () => { ring?.remove(); ring = L.circle([lat, lon], { radius: 700, color: css('roof'), weight: 1.5, dashArray: '3 7', fillOpacity: 0.08, interactive: false }).addTo(map); mark.remove(); S.pick = null;
      openCard(`<h2 style="--c:${css('roof')}">${esc(t('pubT'))}</h2><p>${esc(t('pubNote'))}</p><ul class="pubs">${list.map(([n, a, kw]) => `<li><a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${n} ${a}`)}"><b>${esc(n)}</b><small>${esc(a)}</small><em>${num(kw)} kW</em></a></li>`).join('')}</ul>`); }).addTo(areas);
  }
  // The circles would touch until zoom 13, so farther out one circle stands for the city.
  if (map.getZoom() >= 13) { whole.remove(); areas.addTo(map); } else { areas.remove(); whole.addTo(map); }
}
map.on('moveend', publicRoofs);

// ---------- ranking ----------
const RANKED = ['solar', 'onshore', 'offshore', 'plant', 'fab'];
function ranking(k = 'solar') {
  const d = S.data[k]; if (!d) return; S.nation = ''; const giga = k === 'plant'; S.pick = null; mark.remove(); ring?.remove(); ring = null; const sum = new Map();
  for (let i = 0; i < d.n; i++) {
    if (S.t < LAST && d.q[i] > S.t) continue; const c = S.countries[d.c[i]]; if (!c) continue;
    sum.set(c, (sum.get(c) || 0) + (d.w ? d.w[i] / (giga ? 1000 : 1) : k === 'solar' ? hectares(d.s[i]) : 1));
  }
  const top = [...sum].sort((a, b) => b[1] - a[1]), own = home2(), mine = own ? top.findIndex(([c]) => c === own) : -1;
  const line = ([c, v], i) => `<li${i === mine ? ' class="own"' : ''}><button type="button" data-c="${esc(c)}"><em>${i + 1}</em><span>${esc(place(c))}<u style="width:${Math.max(1.5, (v / top[0][1]) * 100)}%"></u></span><b>${num(k === 'fab' ? v : round(v))}</b></button></li>`;
  openCard(`<h2>${esc(t('rankT'))}</h2><div class="seg" role="group">${RANKED.map((x) => `<button type="button" data-r="${x}" aria-pressed="${x === k}" style="--c:${css(x)}">${esc(t(x))}</button>`).join('')}</div><p class="fine">${esc(giga ? 'GW' : t(k === 'solar' ? 'ha' : k === 'fab' ? 'perF' : 'perW'))} · ${esc(t('until', { d: giga ? '2026' : k === 'fab' ? '2026' : S.t >= LAST ? when(k === 'offshore' ? 29 : 26) : S.t < 1 ? t('before') : when(Math.floor(S.t)) }))}${k === 'offshore' ? ` · ${esc(t('seaNote'))}` : ''}</p>${mine >= 0 ? `<p class="lead">${t('yours', { c: esc(place(own)), n: `<b>${mine + 1}</b>` })}</p>` : ''}${top.length > 1 ? vsBtn(own || top[0][0]) : ''}<ol class="rank" style="--c:${css(k)}">${top.slice(0, 15).map(line).join('')}${mine >= 15 ? line(top[mine], mine) : ''}</ol><p class="fine">${esc(t(giga ? 'plantNote' : k === 'fab' ? 'fabNote' : 'roofRank'))}</p>`);
  $('cardBody').querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => ranking(b.dataset.r)));
  $('cardBody').querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', () => nation(b.dataset.c)));
}
// ---------- five questions a day ----------
// saved.quiz: { day, marks: [1, 0, …] } as far as today's round went; saved.run: { last, n } days in a row.
const quizToday = () => (saved.quiz?.day === today() ? saved.quiz.marks : []);
const quizSub = () => { const m = quizToday(); $('quizBtnS').textContent = m.length >= 5 ? t('quizDone', { n: m.reduce((a, b) => a + b, 0) }) : m.length ? t('quizOn', { n: m.length + 1 }) : t('quizS'); };
async function quiz(free) {
  $('quizBtn').classList.add('busy'); await Promise.all([ready, more]).catch(() => {}); $('quizBtn').classList.remove('busy'); if (RANKED.some((k) => !S.data[k])) { toast('offline'); return; }
  const day = today(), list = questions(free ? (Math.random() * 2 ** 32) >>> 0 : seedOf(day), RANKED.map((k) => [k, score(k)])), marks = free ? [] : [...quizToday()];
  if (playing) play(false);
  const dots = () => `<div class="dots" role="img" aria-label="${marks.length}/${list.length}">${list.map((_, i) => `<i class="${i < marks.length ? (marks[i] ? 'yes' : 'no') : i === marks.length ? 'now' : ''}"></i>`).join('')}</div>`;
  const amount = (k, v) => `${num(k === 'fab' ? v : v < 10 && k === 'plant' ? Number(v.toFixed(1)) : round(v), 1)} ${t(k === 'solar' ? 'ha' : k === 'fab' ? 'perF' : k === 'plant' ? 'gw' : 'perW')}`;
  const put = (html) => { openCard(html); $('cardBody').querySelector('[data-first]')?.focus({ preventScroll: true }); };
  function ask() {
    if (marks.length >= list.length) { end(); return; }
    dropCard(); const q = list[marks.length];
    put(`<h2>${esc(t(free ? 'quizFree' : 'quiz'))}</h2>${dots()}<p class="ask">${t('quizQ', { k: `<b style="color:${css(q.kind)}">${esc(t(q.kind))}</b>` })}</p><div class="picks">${[q.a, q.b].map((c) => `<button type="button" data-pick="${c}" style="--c:${css(q.kind)}">${esc(place(c))}</button>`).join('')}</div>`);
    $('cardBody').querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => told(q, b.dataset.pick), { once: true }));
  }
  function told(q, picked) {
    const win = q.va > q.vb ? q.a : q.b, right = picked === win, top = Math.max(q.va, q.vb), times = top / Math.min(q.va, q.vb); marks.push(right ? 1 : 0);
    if (!free) { saved.quiz = { day, marks }; keep({ quiz: saved.quiz }); if (marks.length >= list.length) { saved.run = { last: day, n: streak(saved.run?.last, saved.run?.n || 0, day) }; keep({ run: saved.run }); } quizSub(); }
    dropCard(); globe?.choose(win); navigator.vibrate?.(right ? [12, 40, 12] : 30);
    put(`<h2 class="${right ? 'yes' : 'no'}" role="status">${esc(t(right ? 'quizYes' : 'quizNo', { c: place(win) }))}</h2>${dots()}<div class="picks shown" style="--c:${css(q.kind)}">${[[q.a, q.va], [q.b, q.vb]].map(([c, v]) => `<div class="${c === win ? 'win' : ''}"><b>${esc(place(c))}</b><span>${esc(amount(q.kind, v))}</span><u style="width:${(v / top) * 100}%"></u></div>`).join('')}</div><p>${esc(`${t(q.kind)} · ${t('vsTimes', { c: place(win), n: num(times, times < 10 ? 1 : 0) })}`)}</p><div class="acts"><button type="button" class="btn" data-compare>${esc(t('quizWhy'))}</button><button type="button" class="btn main" data-first data-go>${esc(t(marks.length >= list.length ? 'quizEnd' : 'quizNext'))}</button></div>`);
    $('cardBody').querySelector('[data-go]').addEventListener('click', ask); $('cardBody').querySelector('[data-compare]').addEventListener('click', () => versus(q.a, q.b, win)); const r = reach(win); if (r) frame(r, 9);
  }
  function end() {
    const n = marks.reduce((a, b) => a + b, 0), run = saved.run?.n || 0; dropCard();
    put(`<h2>${esc(t(n === 5 ? 'quizAll' : n >= 3 ? 'quizGood' : 'quizTry'))}</h2>${dots()}<p class="lead">${t('quizScore', { n: `<b>${n}</b>` })}${!free && run > 1 ? ` ${esc(t('quizRun', { n: run }))}` : ''}</p>${free ? '' : `<p>${esc(t('quizBack'))}</p>`}<div class="acts"><button type="button" class="btn" data-first data-more>${esc(t('quizAgain'))}</button>${free ? '' : `<button type="button" class="btn main" data-tell>${esc(t('quizTell'))}</button>`}</div><p class="fine">${esc(t('quizNote'))}</p>`);
    $('cardBody').querySelector('[data-more]').addEventListener('click', () => quiz(true));
    $('cardBody').querySelector('[data-tell]')?.addEventListener('click', async () => {
      const url = `${location.origin}${location.pathname}#quiz`, text = `GridSight ${t('quiz')} ${day}\n${marks.map((m) => (m ? '🟩' : '🟥')).join('')} ${n}/5`;
      try { if (navigator.share) await navigator.share({ text, url }); else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('quizCopied'); } } catch (err) { if (err?.name !== 'AbortError') toast('copyFail'); }
    });
  }
  ask();
}
$('quizBtn').addEventListener('click', () => quiz());
$('rankBtn').addEventListener('click', () => ranking(RANKED.find((k) => S.on[k]) || 'solar'));
$('satBtn').addEventListener('click', () => { S.satBy = 'hand'; base(!S.sat); });

// ---------- menu, language ----------
$('menuBtn').addEventListener('click', () => { $('menu').hidden = !$('menu').hidden; $('menuBtn').setAttribute('aria-expanded', !$('menu').hidden); });
$('aboutBtn').addEventListener('click', () => { $('menu').hidden = true; openCard(`<h2>${esc(t('aboutT'))}</h2>${[1, 2, 3, 5, 6, 4].map((i) => `<p>${TEXT[lang][`about${i}`]}</p>`).join('')}<div class="acts"><a class="btn" href="https://wiki.openstreetmap.org/wiki/Tag:generator:source=solar" target="_blank" rel="noopener">${esc(t('addRoof'))}</a></div>`); });
$('langs').addEventListener('click', (e) => { const l = e.target.closest('button')?.dataset.l; if (l) { lang = l; keep({ lang }); $('menu').hidden = true; closeCard(); words(); } });
function words() {
  document.documentElement.lang = { zh: 'zh-Hant', en: 'en', ja: 'ja', es: 'es' }[lang];
  document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = t(e.dataset.t); }); $('q').placeholder = t('search'); $('q').setAttribute('aria-label', t('search')); $('time').setAttribute('aria-label', t('built')); $('map').setAttribute('aria-label', t('tag'));
  $('play').querySelector('.sr').textContent = t('play');
  $('layers').innerHTML = KINDS.map((k) => `<button type="button" data-k="${k}" style="--c:${css(k)}"><span>${esc(t(k))}</span><i></i></button>`).join('');
  $('every').textContent = t('every');
  $('langs').innerHTML = [['zh', '中文'], ['en', 'EN'], ['ja', '日本語'], ['es', 'ES']].map(([k, n]) => `<button type="button" data-l="${k}" aria-pressed="${k === lang}">${n}</button>`).join('');
  homeSub(); quizSub(); base(S.sat); numbers(); dimWords(); $('fold').firstElementChild.textContent = t($('dock').classList.contains('folded') ? 'unfold' : 'foldIt'); $('tall').textContent = t('tallMw');
}
words();

// ---------- load ----------
const put = (k, d, look = LOOK[k]) => { S.data[k] = d; if (glow && look) { S.layer[k] = glow.add(d, COLOR[k], look); S.layer[k].visible = S.on[k]; } if (globe && look) globe.set(k, d, COLOR[k], look, k === 'solar' ? 1 : 0).visible = S.on[k]; numbers(); };
const ready = (async () => {
  try {
    const meta = await (await fetch('data/meta.json')).json(); S.countries = meta.countries; S.roofTotal = meta.roofs; S.roofIndex = new Set(meta.roofTiles); S.panelIndex = new Set(meta.panelTiles); numbers();
    await Promise.all([loadPoints('solar').then((d) => put('solar', d)), loadPoints('offshore').then((d) => put('offshore', d))]); $('load').hidden = true;
    await Promise.all([loadPoints('onshore').then((d) => put('onshore', d)), loadRoofGrid().then((d) => { if (glow) { S.layer.roof = glow.add(d, COLOR.roof, LOOK.roofGrid); S.layer.roof.visible = S.on.roof; } if (globe) globe.set('roof', d, COLOR.roof, LOOK.roofGrid, 1).visible = S.on.roof; })]);
    detail();
    if (!saved.seen) { keep({ seen: 1 }); if (!globe?.on) toast('tapHint'); }
  } catch { if (glow) fail('offline'); }
})();
S.ready = ready;
// Power plants and factories come after the first picture is up.
const more = S.more = ready.then(async () => {
  const get = async (f) => (await fetch(`data/${f}`)).json();
  await Promise.all([
    get('plants.json').then((rows) => {
      const d = plantSet(rows, S.countries), layers = []; put('plant', d, null);
      if (glow) FUEL.forEach((_, f) => { const at = []; for (let i = 0; i < d.n; i++) if (rows[i][3] === f) at.push(i); const pick = (a, T) => T.from(at, (i) => a[i]); layers.push(glow.add({ n: at.length, x: pick(d.x, Float32Array), y: pick(d.y, Float32Array), q: pick(d.q, Uint8Array), s: pick(d.s, Uint8Array) }, FUELC[f], LOOK.plant)); });
      S.layer.plant = { set visible(v) { layers.forEach((l) => { l.visible = v; }); } }; S.layer.plant.visible = S.on.plant;
      if (globe) globe.set('plant', d, (i) => FUELC[rows[i][3]], LOOK.plant).visible = S.on.plant;
    }),
    get('tech.json').then((j) => { put('dc', centreSet(j.dc, S.countries)); put('tech', factorySet(j.more, S.countries)); put('fab', fabSet(j.fabs, S.countries)); fabMarks(); }),
  ]);
  raise(); if (!navigator.connection?.saveData) globe?.sharpen().catch(() => {});
}).catch(() => {});

// A place in the address can be shared: #lat,lon,zoom
const h = /^#(-?[\d.]+),(-?[\d.]+),([\d.]+)(,p)?$/.exec(location.hash);
if (history.state?.card) history.replaceState(null, '', location.href);
/** #country=TW and #vs=TW,JP open a card. The address is cleared at once, so that closing the card does not open it again. */
function byLink() {
  const one = /^#country=([A-Z]{2})$/.exec(location.hash), two = /^#vs=([A-Z]{2}),([A-Z]{2})$/.exec(location.hash); if (!one && !two && location.hash !== '#quiz') return false;
  history.replaceState(null, '', location.pathname + location.search); if (one) nation(one[1]); else if (two) versus(two[1], two[2]); else quiz(); return true;
}
byLink();
if (h) {
  map.setView([Number(h[1]), Number(h[2])], Math.min(19, Math.max(2, Number(h[3]))));
  if (h[4]) more.then(detail).then(() => { const p = pickAt(L.latLng(Number(h[1]), Number(h[2]))); if (p) show(p); });
}
map.on('moveend', () => { const c = map.getCenter(), z = map.getZoom(); history.replaceState(history.state, '', z > 3.5 ? `#${c.lat.toFixed(4)},${(((c.lng + 540) % 360) - 180).toFixed(4)},${z}` : location.pathname + location.search); });
addEventListener('hashchange', () => { if (byLink()) return; if (/^#(analyze|sites|site\?|trends)/.test(location.hash)) location.replace(`watch.html${location.hash}`); }); // links from before the map existed
if (globe && !S.flat && !h) { space(); globe.arrive(); } dimWords();
S.boards = () => RANKED.map((k) => [k, score(k)]); S.map = map; S.around = around; S.setTime = setTime; S.show = show;
// ---------- a tour of the largest there is ----------
const REST = 9000;
/** The stops come from the data itself, so they stay right when it changes. */
function stops() {
  const { plant, solar, offshore, fab } = S.data, out = [], best = (f) => plant.info.findIndex((r) => r[3] === f && !r[9]);
  const at = (d, i) => ({ lat: latOf(d.y[i]), lon: lonOf(d.x[i]) }), big = (f, key) => { const i = best(f); if (i >= 0) out.push({ ...at(plant, i), z: 13.5, title: plantName(plant.info[i]), text: t(key, { n: num(plant.w[i]), c: place(plant.info[i][4]) }) }); };
  big(1, 'tHydro'); big(0, 'tNuke');
  let s = 0; for (let i = 1; i < solar.n; i++) if (solar.s[i] > solar.s[s]) s = i; const ha = hectares(solar.s[s]);
  out.push({ ...at(solar, s), z: 11.5, title: t('tSolarT'), text: t('tSolar', { n: num(Math.floor(ha / 1000) * 1000), f: num(Math.floor(ha / 714) * 1000), c: place(S.countries[solar.c[s]]) }) });
  const cell = new Map(); for (let i = 0; i < offshore.n; i++) { const k = `${Math.floor(offshore.x[i] / (GRID / 720))},${Math.floor(offshore.y[i] / (GRID / 720))}`, o = cell.get(k) || { n: 0, x: 0, y: 0, i }; o.n++; o.x += offshore.x[i]; o.y += offshore.y[i]; cell.set(k, o); }
  const w = [...cell.values()].sort((a, b) => b.n - a.n)[0]; out.push({ lat: latOf(w.y / w.n), lon: lonOf(w.x / w.n), z: 9.5, title: t('tWindT'), text: t('tWind', { n: num(w.n), c: place(S.countries[offshore.c[w.i]]) }) });
  const f = fab.info[0]; out.push({ lat: f.lat, lon: f.lon, z: 11.5, title: cityName(f), text: t('tFab', { n: f.list.length, m: [...new Set(f.list.map(maker))].slice(0, 3).join('、') }) });
  big(5, 'tGeo'); return out;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function startTour() {
  $('menu').hidden = true; closeCard(); if (playing) play(false); await Promise.all([ready, more]); if (tour || !S.data.plant || !S.data.fab) return;
  if (S.t < LAST) setTime(LAST); tour = { list: stops(), i: -1, run: 0, sat: S.sat, auto: !calm }; $('hint').hidden = true; roomAt = -1e9;
  document.body.classList.add('touring'); $('tour').hidden = false; if (!history.state?.card) history.pushState({ card: 1 }, '', location.href); stop(0); $('tourR').focus({ preventScroll: true });
}
function endTour(back) {
  if (!tour) return; const { sat } = tour; tour = null; roomAt = -1e9; document.body.classList.remove('touring'); $('tour').hidden = true; mark.remove(); if (S.sat !== sat) base(sat); if (globe && !S.flat && !globe.on && $('card').hidden) { const c = map.getCenter(); space({ lat: c.lat, lng: c.lng, zoom: Math.min(6, map.getZoom()) }); } if (globe) { globe.own = !globe.on; globe.wake(); } if (back !== true && history.state?.card && $('card').hidden) history.replaceState(null, '', location.href);
}
async function stop(i) {
  const o = tour, run = ++o.run, x = o.list[o.i = i], live = () => tour === o && o.run === run, last = i === o.list.length - 1; mark.remove(); $('tour').classList.remove('rest');
  $('tourN').textContent = `${i + 1} / ${o.list.length}`; $('tourT').textContent = x.title; $('tourP').textContent = x.text; $('tourL').disabled = !i; $('tourR').lastElementChild.textContent = t(last ? 'finish' : 'next'); roomAt = -1e9; if (!calm) for (const e of [$('tourT'), $('tourP')]) e.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'ease-out' });
  const c = map.unproject(map.project([x.lat, x.lon], x.z).add(aside()), x.z);
  if (!globe || S.flat || calm) { if (globe?.on) toMap(x.lat, x.lon); if (calm) map.setView(c, x.z, { animate: false }); else map.flyTo(c, x.z, { duration: 3 }); await wait(calm ? 50 : 3100); } else {
    if (!globe.on) { const m = map.getCenter(); map._stop(); if (map.getZoom() > 5) { map.flyTo(m, 5, { duration: 1.1 }); await wait(1200); if (!live()) return; } if (!globe.on) { const n = map.getCenter(); space({ lat: n.lat, lng: n.lng, zoom: Math.min(5, map.getZoom()) }); } await wait(650); if (!live()) return; }
    if (!await globe.turn(x.lat, x.lon, 3, 1900) || !live()) return; await wait(250); if (!live()) return;
    if (!await dive(x.lat, x.lon) || !live()) return; if (!S.sat) base(true); map.flyTo(c, x.z, { duration: 2.2 }); await wait(2300);
  }
  if (!live()) return; if (!S.sat) base(true); mark.setLatLng([x.lat, x.lon]).addTo(map); if (!o.auto) return;
  $('tour').classList.add('rest'); await wait(REST); if (live() && o.auto) { if (last) endTour(); else stop(i + 1); }
}
$('tourBtn').addEventListener('click', startTour); $('tourX').addEventListener('click', () => endTour());
$('tourL').addEventListener('click', () => tour && stop(Math.max(0, tour.i - 1))); $('tourR').addEventListener('click', () => { if (!tour) return; if (tour.i === tour.list.length - 1) endTour(); else stop(tour.i + 1); });
// Whoever takes hold of the world looks around at their own pace; "next" still goes on.
for (const id of ['map', 'globe']) $(id).addEventListener('pointerdown', () => { if (tour) { tour.auto = false; $('tour').classList.remove('rest'); } });
S.tour = () => tour;

// On an upright phone the panel folds down to the total and the years, and the globe takes the room.
function fold(on, quick) {
  const d = $('dock'), was = d.offsetHeight; d.classList.toggle('folded', on); $('fold').setAttribute('aria-expanded', !on); $('fold').firstElementChild.textContent = t(on ? 'unfold' : 'foldIt'); roomAt = -1e9; globe?.wake();
  if (!quick) { keep({ fold: on }); const by = was - d.offsetHeight; if (!calm && by) d.animate([{ transform: `translateY(${-by}px)` }, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.85,.25,1)' }); }
}
$('fold').addEventListener('click', () => fold(!$('dock').classList.contains('folded')));
let slide = null;
$('dock').addEventListener('touchstart', (e) => { slide = shape() === 'tall' && e.touches.length === 1 && e.target.id !== 'time' ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
$('dock').addEventListener('touchend', (e) => { if (!slide) return; const x = e.changedTouches[0].clientX - slide[0], y = e.changedTouches[0].clientY - slide[1]; slide = null; if (Math.abs(y) > 36 && Math.abs(y) > Math.abs(x) * 1.4) { const on = y > 0; if (on !== $('dock').classList.contains('folded')) fold(on); } }, { passive: true });
tab(['go', 'kind', 'time'].includes(saved.tab) ? saved.tab : 'go'); fold(saved.fold ?? innerHeight < 660, true); // short phones start folded, so the globe is what one sees
// Told once: what the globe can do. It goes away at the first touch.
if (globe?.on && !saved.hinted) {
  $('hint').textContent = t('hint'); $('hint').hidden = false; const m = room(); $('hint').style.cssText = `left:${m.x}px;top:${m.y + m.r * 0.5}px`; const done = () => { $('hint').hidden = true; keep({ hinted: 1 }); };
  $('globe').addEventListener('pointerdown', done, { once: true }); setTimeout(done, 9000);
}
// Names are made ready for the search while nothing else happens.
more.then(() => (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => known('zz'), { timeout: 6000 }));

// Panels lean a little towards the pointer, as if they had weight.
if (!calm && matchMedia('(pointer: fine)').matches) for (const e of [$('dock'), $('card')]) {
  e.addEventListener('pointermove', (m) => { const b = e.getBoundingClientRect(); e.style.setProperty('--ry', `${((m.clientX - b.left) / b.width - 0.5) * 3}deg`); e.style.setProperty('--rx', `${(0.5 - (m.clientY - b.top) / b.height) * (e.id === 'dock' ? 6 : 2)}deg`); });
  e.addEventListener('pointerleave', () => { e.style.setProperty('--ry', '0deg'); e.style.setProperty('--rx', '0deg'); });
}
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === '127.0.0.1') navigator.serviceWorker?.register('sw.js').catch(() => {});
