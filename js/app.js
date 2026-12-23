// GridSight UI. Core logic lives in ./core (pure, unit-tested).
import { distinctPlaces, rankSuggestions, bboxFromCenter, bboxCenter, validBbox, parseBboxString, bboxSizeKm, ringBbox, validRing, ringAreaHa, polygonMask } from './core/geo.js';
import { StacClient, ymd } from './core/stac.js';
import { RasterReader } from './core/raster.js';
import { readAhead, Pipeline, CancelledError } from './core/pipeline.js';
import { patches, confidence, downsampleRgba, trueColor, radarImage, classOverlay, pvOverlay, CLASS_COLORS, DEFAULT_THRESHOLDS, shouldAlert, nextAlertPct, hotspots, analyzePair, analyzeRadarPair } from './core/analysis.js';
import { toCsv, resultRow, seriesRows, toGeoJson, linearLonLat, safeFileName } from './core/exporters.js';
import { parseSitesFile } from './core/importer.js';
import { METHOD, SiteStore, SITE_TYPES, DUE_CHOICES, encodeShare, decodeShare } from './core/store.js';
import { makeT, detectLang, LANGS } from './core/i18n.js';
import { PRESETS, presetName } from './presets.js';
import { STORIES } from './stories.js';
import { siteReportHtml, fleetReportHtml, historySvg } from './core/report.js';
import { fleetKpis, fleetOrder, capacityMw, lastCheck, levelOf, levelName, activityFeed, checkQueue, runChecks, fleetRows, fleetGeoJson, STATUS_FILTERS, statusCounts, filterSites } from './core/fleet.js';
import { timelineDates, startDates, detectBuilt, buildCurve, describeBuild, shrinkMap, packMap, unpackMap, onsetRgba, buildSvg, buildText } from './core/build.js';
import { clipType, clipMoment, recordClip } from './core/clip.js';
import { putFrames, getFrames, pruneFrames } from './frames.js';
import { defaultBaseline, baselineFor, sortSites, clusterPoints, worstStatus } from './core/portfolio.js';
import { dedupeScenes, nearestScene, datePos, posDate, yearTicks } from './core/scenes.js';
import { fuzzy, highlight } from './core/fuzzy.js';

{
  const $ = (id) => document.getElementById(id);
  const store = new SiteStore(safeStorage());
  let lang = detectLang(store.settings.lang, navigator.language);
  let t = makeT(lang);

  const stac = new StacClient();
  const reader = new RasterReader({ GeoTIFF: window.GeoTIFF, proj4: window.proj4 });
  // Load a vendor script once, on demand.
  const scripts = {};
  const loadScript = (src) => scripts[src] || (scripts[src] = new Promise((res, rej) => {
    const el = Object.assign(document.createElement('script'), { src, async: true });
    el.onload = res; el.onerror = () => { delete scripts[src]; rej(new Error(`Failed to fetch ${src}`)); };
    document.head.appendChild(el);
  }));
  const ensureGeoTIFF = async () => { if (!window.GeoTIFF) await loadScript('vendor/geotiff.js'); reader.GeoTIFF = window.GeoTIFF; };
  // Warm it up when the browser is idle so the first analysis starts fast.
  (window.requestIdleCallback || ((f) => setTimeout(f, 2500)))(() => ensureGeoTIFF().catch(() => {}));
  // Pixel comparison in a Web Worker; falls back to the main thread if workers are unavailable.
  const runJob = (() => {
    let worker = null, seq = 0;
    const pending = new Map();
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => {
        const p = pending.get(e.data.id);
        if (!p) return;
        pending.delete(e.data.id);
        e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.out);
      };
      worker.onerror = () => { for (const p of pending.values()) p.fallback(); pending.clear(); worker = null; };
    } catch { worker = null; }
    return (kind, args) => new Promise((resolve, reject) => {
      const fallback = () => { try { resolve((kind === 'radar' ? analyzeRadarPair : analyzePair)(...args)); } catch (err) { reject(err); } };
      if (!worker) { fallback(); return; }
      const id = ++seq;
      pending.set(id, { resolve, reject, fallback });
      worker.postMessage({ id, kind, args });
    });
  })();
  const pipeline = new Pipeline({ stac, reader, compareFn: (...a) => runJob('optical', a), radarFn: (...a) => runJob('radar', a) });
  const imgOf = (r, bands) => (r.mode === 'radar' ? radarImage(bands, r.width, r.height) : trueColor(bands, r.width, r.height));

  const dueDays = () => (DUE_CHOICES.includes(store.settings.dueDays) ? store.settings.dueDays : 7);
  const state = { polygon: null, bbox: null, result: null, series: null, abort: null, sAbort: null, activeSiteId: null, chart: null, fleetStatus: 'all', fleetType: '' };

  // ---------- map ----------
  const map = L.map('map', { zoomControl: true, worldCopyJump: true }).setView([23.7, 120.9], 7);
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' });
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery &copy; Esri' });
  const osmDark = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 16, attribution: 'Map &copy; Esri' });
  sat.addTo(map);
  const darkMq = window.matchMedia?.('(prefers-color-scheme: dark)');
  L.control.layers({ Satellite: sat, Map: osm, 'Map (dark)': osmDark }, null, { position: 'topright' }).addTo(map);
  // The plain street map follows the system theme.
  darkMq?.addEventListener?.('change', (e) => {
    if (e.matches && map.hasLayer(osm)) { map.removeLayer(osm); osmDark.addTo(map); }
    else if (!e.matches && map.hasLayer(osmDark)) { map.removeLayer(osmDark); osm.addTo(map); }
  });
  map.on('baselayerchange', (e) => { if (e.layer === osm && darkMq?.matches) { map.removeLayer(osm); osmDark.addTo(map); } });
  const aoi = L.rectangle([[0, 0], [0, 0]], { color: '#ff7a45', weight: 2, fill: false });
  const overlays = { change: null, before: null, after: null, pv: null };
  const aoiPoly = L.polygon([], { color: '#ff5a1f', weight: 3, fillOpacity: 0.06 });

  map.on('click', (e) => !drawing && !polyMode && setBbox(bboxFromCenter(e.latlng.lat, e.latlng.lng, Number($('side').value)), false));

  const onFleet = () => ['sites', 'site'].includes(document.body.dataset.view);
  function setBbox(b, fit = true, keepPolygon = false) {
    $('found').hidden = true; hideStories();
    if (!validBbox(b)) { toast(t('errors.area')); return false; }
    state.bbox = b;
    if (!keepPolygon) { state.polygon = null; map.removeLayer(aoiPoly); }
    aoi.setBounds([[b[1], b[0]], [b[3], b[2]]]);
    if (!map.hasLayer(aoi) && !onFleet()) aoi.addTo(map);
    $('bbox').value = b.map((v) => v.toFixed(5)).join(', ');
    if (typeof scheduleStrip === 'function') scheduleStrip();
    if (fit && !onFleet()) map.fitBounds(aoi.getBounds(), { padding: [40, 40], maxZoom: 15 });
    return true;
  }

  // ---------- stories: real places filling up, shown until a place is chosen ----------
  let storyEye = null;
  function hideStories() { if ($('stories').hidden) return; $('stories').hidden = true; storyEye?.disconnect(); $('storyRail').querySelectorAll('video').forEach((v) => v.pause()); }
  function renderStories() {
    $('storyRail').innerHTML = STORIES.map((s, i) => `<button type="button" class="story" data-i="${i}"><video muted loop playsinline preload="none" poster="stories/${s.id}.jpg" src="stories/${s.id}.mp4" tabindex="-1" aria-hidden="true"></video><span><b>${esc(s[lang] || s.name)}</b>${s.from.slice(0, 4)} → ${s.to.slice(0, 4)}</span></button>`).join('');
    storyEye?.disconnect();
    const still = calm() || navigator.connection?.saveData;
    storyEye = new IntersectionObserver((es) => es.forEach((e) => { const v = e.target; if (e.isIntersecting && !still) v.play().catch(() => {}); else v.pause(); }), { threshold: 0.6 });
    $('storyRail').querySelectorAll('video').forEach((v) => storyEye.observe(v));
  }
  $('storiesClose').addEventListener('click', hideStories);
  $('storyRail').addEventListener('click', (e) => {
    const s = STORIES[e.target.closest('.story')?.dataset.i];
    if (!s || state.abort || state.batch) return;
    $('source').value = 'optical';
    setBbox(s.bbox); $('dBefore').value = s.from; $('dAfter').value = s.to; nameArea(s[lang] || s.name);
    $('runBtn').click();
  });

  // ---------- draw area ----------
  let drawing = false, drawStart = null, drawRect = null;
  const mapEl = map.getContainer();
  function setDrawing(on) {
    drawing = on;
    $('drawBtn').setAttribute('aria-pressed', String(on));
    $('drawBtn').textContent = t(on ? 'drawing' : 'drawArea');
    mapEl.classList.toggle('drawing', on);
    if (on) { map.dragging.disable(); map.touchZoom.disable(); } else { map.dragging.enable(); map.touchZoom.enable(); }
  }
  $('drawBtn').addEventListener('click', () => { setDrawing(!drawing); if (drawing) revealMap(); });
  mapEl.addEventListener('pointerdown', (e) => {
    if (!drawing || e.target.closest('.leaflet-control, .maptools, .mapstat')) return;
    e.preventDefault();
    mapEl.setPointerCapture(e.pointerId);
    drawStart = map.mouseEventToLatLng(e);
    drawRect = L.rectangle([drawStart, drawStart], { color: '#1f3cff', weight: 2, fillOpacity: 0.08 }).addTo(map);
  });
  mapEl.addEventListener('pointermove', (e) => { if (drawing && drawStart) drawRect.setBounds([drawStart, map.mouseEventToLatLng(e)]); });
  mapEl.addEventListener('pointerup', (e) => {
    if (!drawing || !drawStart) return;
    const end = map.mouseEventToLatLng(e);
    map.removeLayer(drawRect);
    const b = [Math.min(drawStart.lng, end.lng), Math.min(drawStart.lat, end.lat), Math.max(drawStart.lng, end.lng), Math.max(drawStart.lat, end.lat)].map((v) => Math.round(v * 1e6) / 1e6);
    drawStart = null; drawRect = null;
    setDrawing(false);
    if (b[2] - b[0] < 1e-4 || b[3] - b[1] < 1e-4) return;
    setBbox(b);
  });
  $('locBtn').addEventListener('click', () => {
    if (!navigator.geolocation) { toast(t('locFail')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => setBbox(bboxFromCenter(p.coords.latitude, p.coords.longitude, Number($('side').value))),
      () => toast(t('locFail')), { enableHighAccuracy: false, timeout: 10000 },
    );
  });

  // ---------- polygon drawing ----------
  let polyMode = false, polyPts = [];
  const polyLine = L.polyline([], { color: '#1f3cff', weight: 2, dashArray: '4 4' });
  const polyDots = L.layerGroup();
  function setPolygon(ring, fit = true) {
    if (!validRing(ring)) { toast(t('errors.area')); return false; }
    if (!setBbox(ringBbox(ring), fit, true)) return false;
    state.polygon = ring;
    aoiPoly.setLatLngs(ring.map(([lon, lat]) => [lat, lon]));
    if (!map.hasLayer(aoiPoly) && !onFleet()) aoiPoly.addTo(map);
    return true;
  }
  function updatePolyBtn() {
    $('polyBar').hidden = !polyMode;
    $('polyDone').textContent = t('polyFinish', { n: polyPts.length }); $('polyDone').disabled = polyPts.length < 3;
    $('polyBtn').setAttribute('aria-pressed', String(polyMode));
    $('polyBtn').textContent = polyMode ? t('polyFinish', { n: polyPts.length }) : t('drawPolygon');
    $('polyCancel').hidden = !polyMode;
  }
  function endPoly(commit) {
    if (commit && polyPts.length >= 3) setPolygon(polyPts.slice());
    else if (commit) toast(t('polyHelp'));
    if (commit && polyPts.length < 3) return;
    polyMode = false; polyPts = [];
    polyLine.setLatLngs([]); polyDots.clearLayers();
    map.removeLayer(polyLine); map.removeLayer(polyDots);
    map.doubleClickZoom.enable();
    mapEl.classList.remove('drawing');
    updatePolyBtn();
  }
  $('polyBtn').addEventListener('click', () => {
    if (polyMode) { endPoly(true); return; }
    if (drawing) setDrawing(false);
    polyMode = true; polyPts = [];
    polyLine.addTo(map); polyDots.addTo(map);
    map.doubleClickZoom.disable();
    mapEl.classList.add('drawing');
    updatePolyBtn();
    if (polyPts && !polyPts.length) revealMap();
    toast(t('polyHelp'));
  });
  $('polyCancel').addEventListener('click', () => endPoly(false));
  $('polyDone').addEventListener('click', () => { endPoly(true); if (isPhone()) setSheet('half'); });
  $('polyStop').addEventListener('click', () => endPoly(false));
  map.on('click', (e) => {
    if (!polyMode) return;
    polyPts.push([Math.round(e.latlng.lng * 1e6) / 1e6, Math.round(e.latlng.lat * 1e6) / 1e6]);
    polyLine.setLatLngs([...polyPts, polyPts[0]].map(([lon, lat]) => [lat, lon]));
    L.circleMarker(e.latlng, { radius: 5, color: '#1f3cff', fillColor: '#fff', fillOpacity: 1, weight: 2 }).addTo(polyDots);
    updatePolyBtn();
  });
  map.on('dblclick', () => polyMode && endPoly(true));
  document.addEventListener('keydown', (e) => { if (polyMode && e.key === 'Escape') endPoly(false); });

  // ---------- scene strip ----------
  const strip = { from: null, to: null, scenes: [], key: '', drag: null, timer: null, seq: 0 };
  const stripYears = 3;
  function stripSetRange(endDate, includeDate = null) {
    const end = new Date(`${endDate}T00:00:00Z`);
    const today = new Date();
    const to = end > today ? ymd(today) : endDate;
    const fromD = new Date(`${to}T00:00:00Z`); fromD.setUTCFullYear(fromD.getUTCFullYear() - stripYears);
    let from = fromD.toISOString().slice(0, 10);
    if (includeDate && includeDate < from) { const d = new Date(`${includeDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 60); from = d.toISOString().slice(0, 10); }
    const floor = $('source').value === 'optical' ? '2017-01-01' : '2015-01-01';
    strip.to = to; strip.from = from < floor ? floor : from;
  }
  function scheduleStrip() {
    clearTimeout(strip.timer);
    strip.timer = setTimeout(loadStrip, 650);
  }
  async function loadStrip() {
    if (!state.bbox || $('view-analyze').hidden) return;
    if (!strip.to) stripSetRange($('dAfter').value || ymd(new Date()), $('dBefore').value);
    const src = $('source').value === 'radar' ? 's1' : 'earthsearch';
    const key = `${src}|${state.bbox.join(',')}|${strip.from}|${strip.to}`;
    $('strip').hidden = false;
    $('stripRange').textContent = `${strip.from.slice(0, 7)}–${strip.to.slice(0, 7)}`;
    if (key === strip.key) { drawStrip(); return; }
    const seq = ++strip.seq;
    $('stripLoad').hidden = false; $('stripLoad').textContent = t('stripLoading');
    try {
      const { provider, features } = await stac.listScenes(state.bbox, strip.from, strip.to, src);
      if (seq !== strip.seq) return;
      strip.scenes = dedupeScenes(features, provider.cloudProp || 'none');
      strip.key = key;
      $('stripLoad').hidden = strip.scenes.length > 0;
      $('stripLoad').textContent = t('stripEmpty');
      drawStrip();
    } catch {
      if (seq !== strip.seq) return;
      $('stripLoad').hidden = false; $('stripLoad').textContent = t('errors.network');
    }
  }
  function drawStrip() {
    if (!strip.from || !strip.to) return;
    const svg = $('stripSvg');
    const W = svg.clientWidth || 300, H = svg.clientHeight || 104;
    const padT = 22, padB = 18, plotH = H - padT - padB;
    const x = (d) => 8 + datePos(d, strip.from, strip.to) * (W - 16);
    const y = (c) => padT + (Math.min(100, c) / 100) * plotH;
    const maxCloud = $('source').value === 'radar' ? 100 : Number($('cloud').value) || 30;
    const ticks = yearTicks(strip.from, strip.to).map((d) => `<line x1="${x(d)}" x2="${x(d)}" y1="${padT}" y2="${H - padB}" stroke="var(--line)"/><text x="${x(d) + 3}" y="${H - 4}" font-size="11" fill="var(--muted)">${d.slice(0, 4)}</text>`).join('');
    const dots = strip.scenes.filter((s) => s.date >= strip.from && s.date <= strip.to).map((s) => {
      const ok = s.cloud <= maxCloud;
      return `<circle cx="${x(s.date).toFixed(1)}" cy="${y(s.cloud).toFixed(1)}" r="${ok ? 3.6 : 2.6}" fill="${ok ? 'var(--cobalt)' : 'none'}" stroke="${ok ? 'none' : 'var(--muted)'}" stroke-width="1.2"><title>${s.date} · ${Math.round(s.cloud)}%</title></circle>`;
    }).join('');
    const limit = `<line x1="8" x2="${W - 8}" y1="${y(maxCloud)}" y2="${y(maxCloud)}" stroke="var(--alarm)" stroke-dasharray="4 4" opacity=".7"/>`;
    const handle = (d, label, color) => {
      if (!d || d < strip.from || d > strip.to) return '';
      const hx = x(d).toFixed(1);
      return `<g class="hdl"><line x1="${hx}" x2="${hx}" y1="14" y2="${H - padB}" stroke="${color}" stroke-width="2.5"/><rect x="${hx - 11}" y="0" width="22" height="18" rx="9" fill="${color}"/><text x="${hx}" y="13" text-anchor="middle" font-size="11.5" font-weight="700" fill="#fff">${label}</text></g>`;
    };
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = ticks + limit + dots + handle($('dBefore').value, 'B', 'var(--cobalt)') + handle($('dAfter').value, 'A', 'var(--alarm)');
    const info = (d) => { const s = strip.scenes.find((q) => q.date === d); return s ? `${d} · ${Math.round(s.cloud)}%` : d || '—'; };
    $('stripInfo').innerHTML = `<b>B</b> ${esc(info($('dBefore').value))} &nbsp; <b>A</b> ${esc(info($('dAfter').value))} &nbsp; · ${esc(t('stripCount', { n: strip.scenes.length }))}<br>${esc(t('stripHelp'))}`;
  }
  function stripPick(clientX, which) {
    const r = $('stripSvg').getBoundingClientRect();
    const p = (clientX - r.left - 8) / Math.max(1, r.width - 16);
    const maxCloud = $('source').value === 'radar' ? 100 : Number($('cloud').value) || 30;
    const s = nearestScene(strip.scenes, posDate(p, strip.from, strip.to), maxCloud);
    if (!s) return;
    if (which === 'B') { if (s.date >= $('dAfter').value) return; $('dBefore').value = s.date; }
    else { if (s.date <= $('dBefore').value) return; $('dAfter').value = s.date; }
    $('win').value = '5';
    drawStrip();
  }
  $('stripBox').addEventListener('pointerdown', (e) => {
    if (!strip.scenes.length) return;
    const r = $('stripSvg').getBoundingClientRect();
    const px = e.clientX - r.left;
    const hx = (d) => 8 + datePos(d, strip.from, strip.to) * (r.width - 16);
    const db = Math.abs(px - hx($('dBefore').value)), da = Math.abs(px - hx($('dAfter').value));
    strip.drag = db <= da ? 'B' : 'A';
    $('stripBox').setPointerCapture(e.pointerId);
    stripPick(e.clientX, strip.drag);
  });
  $('stripBox').addEventListener('pointermove', (e) => { if (strip.drag) stripPick(e.clientX, strip.drag); });
  const endDrag = () => { strip.drag = null; };
  $('stripBox').addEventListener('pointerup', endDrag);
  $('stripBox').addEventListener('pointercancel', endDrag);
  $('stripPrev').addEventListener('click', () => { const d = new Date(`${strip.from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); stripSetRange(d.toISOString().slice(0, 10)); loadStrip(); });
  $('stripNext').addEventListener('click', () => { const d = new Date(`${strip.to}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + stripYears); stripSetRange(d.toISOString().slice(0, 10)); loadStrip(); });
  ['dBefore', 'dAfter', 'cloud'].forEach((id) => $(id).addEventListener('input', () => strip.scenes.length && drawStrip()));
  ['dBefore', 'dAfter'].forEach((id) => $(id).addEventListener('change', () => {
    const b = $('dBefore').value, a = $('dAfter').value;
    if (strip.to && (b < strip.from || a > strip.to || a < strip.from)) { stripSetRange(a || ymd(new Date()), b); scheduleStrip(); }
  }));
  $('source').addEventListener('change', () => { strip.key = ''; stripSetRange($('dAfter').value || ymd(new Date()), $('dBefore').value); scheduleStrip(); });
  const stripRo = new ResizeObserver(() => strip.scenes.length && drawStrip());
  stripRo.observe($('stripBox'));

  // ---------- quick dates ----------
  $('dateChips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-q]');
    if (!b) return;
    if (b.dataset.q === 'latest') {
      const d = new Date(); d.setDate(d.getDate() - 5);
      $('dAfter').value = ymd(d);
      return;
    }
    const n = Number(b.dataset.q);
    const [y, m, d] = ($('dAfter').value || ymd(new Date())).split('-').map(Number);
    $('dBefore').value = ymd(new Date(y - n, m - 1, d));
    renderDateLine();
  });
  /** A date the way people say it: "12 Dec 2025", 2025年12月12日. */
  const niceDate = (d) => { const x = new Date(`${d}T00:00:00Z`); return isNaN(x) ? '—' : x.toLocaleDateString({ zh: 'zh-TW', ja: 'ja-JP', es: 'es-ES' }[lang] || 'en-GB', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }); };
  const monthOf = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString({ zh: 'zh-TW', ja: 'ja-JP', es: 'es-ES' }[lang] || 'en-GB', { year: 'numeric', month: 'short', timeZone: 'UTC' });
  /** Hectares with an everyday comparison: a football pitch is about 0.7 ha. */
  const plainHa = (ha) => { const n = ha / 0.714; return `${fmt(ha, ha < 10 ? 1 : 0)} ha`.replace(' ha', ` ${t('haWord')}`) + (n >= 1.5 ? t('pitches', { n: fmt(n < 20 ? Math.round(n) : Math.round(n / 10) * 10, 0) }) : ''); };
  /** Hectares on their own, without the comparison: one decimal only below 10. */
  const shortHa = (ha) => `${fmt(ha, ha > 0 && ha < 10 ? 1 : 0)} ${t('haWord')}`;
  /** Chinese and Japanese sentences join without a space. */
  const joint = () => (lang === 'zh' || lang === 'ja' ? '' : ' ');
  let lineKey = '';
  function renderDateLine() {
    const a = $('dBefore').value, b = $('dAfter').value;
    lineKey = a + b + lang;
    $('dateLine').textContent = a && b ? t('dateLine', { a: niceDate(a), b: niceDate(b) }) : '';
    const yrs = a.slice(4) === b.slice(4) ? String(Number(b.slice(0, 4)) - Number(a.slice(0, 4))) : '';
    document.querySelectorAll('#dateChips .chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.q === yrs)));
  }
  // Dates are also set by presets, links and the scene strip, so follow the fields themselves.
  setInterval(() => { if (!document.hidden && lineKey !== $('dBefore').value + $('dAfter').value + lang) renderDateLine(); }, 300);
  function renderChips() {
    renderDateLine();
    document.querySelectorAll('.chip[data-q]').forEach((c) => { if (c.dataset.q !== 'latest') c.textContent = t('dYears', { n: c.dataset.q }); });
  }

  // ---------- try an example ----------
  $('tryBtn').addEventListener('click', () => {
    $('preset').value = '0';
    $('preset').dispatchEvent(new Event('change'));
    $('runBtn').click();
  });

  // ---------- recent analyses ----------
  function renderRecent() {
    const list = store.recent;
    $('recentField').hidden = !list.length;
    $('recent').innerHTML = `<option value="">${esc(t('recentPick'))}</option>` + list.map((r, i) =>
      `<option value="${i}">${esc(r.before)} → ${esc(r.after)} · ${esc(bboxCenter(r.bbox).lat.toFixed(3))}, ${esc(bboxCenter(r.bbox).lon.toFixed(3))}${r.changedHa != null ? ` · ${esc(fmt(r.changedHa, 1))} ha` : ''}</option>`).join('');
  }
  $('recent').addEventListener('change', (e) => {
    const r = store.recent[e.target.value];
    if (!r) return;
    setBbox(r.bbox); $('dBefore').value = r.before; $('dAfter').value = r.after;
  });
  $('clearRecent').addEventListener('click', () => { store.clearRecent(); renderRecent(); });

  // ---------- presets & search ----------
  const EXAMPLE_ORDER = [8, 9, 5, 1, 6, 0, 7, 2, 4, 3]; // the best-known places first
  $('examples').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-p]');
    if (!b) return;
    $('preset').value = b.dataset.p; $('preset').dispatchEvent(new Event('change'));
    if (!state.abort && !state.batch) $('runBtn').click(); // picking an example is already the question
  });
  function renderPresets() {
    $('preset').innerHTML = `<option value="">${esc(t('presetPick'))}</option>` +
      PRESETS.map((p, i) => `<option value="${i}">${esc(presetName(p, lang))}</option>`).join('');
    const short = (p) => presetName(p, lang).split(',')[0].replace(/\s*[(（].*$/, '');
    $('examples').innerHTML = EXAMPLE_ORDER.map((i) => `<button class="chip" type="button" data-p="${i}">${esc(short(PRESETS[i]))}</button>`).join('');
  }
  // The name of the current area. It is forgotten as soon as the area moves.
  const named = { key: '', name: '' };
  const areaKey = (b) => { if (!b) return ''; const c = bboxCenter(b); return `${c.lat.toFixed(4)},${c.lon.toFixed(4)}`; };
  function nameArea(name) { named.key = areaKey(state.bbox); named.name = String(name || '').slice(0, 80); }
  const areaName = (b = state.bbox) => (named.key && named.key === areaKey(b) ? named.name : '');
  /** Ask the map search what is there; quiet when it does not answer. */
  async function lookupName(bbox) {
    if (areaName(bbox)) return areaName(bbox);
    const c = bboxCenter(bbox);
    try {
      const res = await fetch(`https://photon.komoot.io/reverse?lat=${c.lat.toFixed(4)}&lon=${c.lon.toFixed(4)}&limit=1`, { signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined });
      const p = (await res.json()).features?.[0]?.properties || {};
      const parts = [p.district || p.name || p.street, p.city || p.county || p.state].filter(Boolean);
      const name = [...new Set(parts)].join(', ');
      if (name && areaKey(state.bbox) === areaKey(bbox)) nameArea(name);
      return name;
    } catch { return ''; }
  }
  $('preset').addEventListener('change', (e) => { // set by the example buttons and the command palette
    const p = PRESETS[e.target.value];
    if (!p) return;
    $('side').value = String(p.side);
    setBbox(bboxFromCenter(p.lat, p.lon, p.side));
    if (p.before) $('dBefore').value = p.before;
    if (p.after) $('dAfter').value = p.after;
    nameArea(presetName(p, lang));
  });
  $('side').addEventListener('change', () => {
    if (!state.bbox) return;
    const c = bboxCenter(state.bbox);
    setBbox(bboxFromCenter(c.lat, c.lon, Number($('side').value)));
  });
  $('bboxForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const b = parseBboxString($('bbox').value);
    if (!b || !setBbox(b)) toast(t('errors.area'));
  });
  // place suggestions (Photon geocoder, built for type-ahead)
  let sugTimer = null, sugCtl = null, sugItems = [], sugIdx = -1;
  function closeSuggest() { $('suggest').hidden = true; $('place').setAttribute('aria-expanded', 'false'); sugIdx = -1; }
  function pickSuggest(i) {
    const s = sugItems[i];
    if (!s) return;
    $('place').value = s.label;
    closeSuggest();
    setBbox(bboxFromCenter(s.lat, s.lon, Number($('side').value)));
    nameArea(s.label);
  }
  function drawSuggest() {
    $('suggest').innerHTML = sugItems.map((s, i) => `<li role="option" id="sug${i}" data-i="${i}" aria-selected="${i === sugIdx}">${esc(s.name)}<small>${esc(s.detail)}</small></li>`).join('');
    $('suggest').hidden = !sugItems.length;
    $('place').setAttribute('aria-expanded', String(!!sugItems.length));
  }
  $('place').addEventListener('input', () => {
    clearTimeout(sugTimer);
    const q = $('place').value.trim();
    if (q.length < 3 || /^-?\d/.test(q)) { sugItems = []; closeSuggest(); return; }
    sugTimer = setTimeout(async () => {
      sugCtl?.abort(); sugCtl = new AbortController();
      try {
        // OpenStreetMap writes both 台中 and 臺中, and the geocoder treats them as different characters: ask for both.
        const asks = [...new Set([q, q.replace(/台(?=[北中南東灣])/g, '臺')])];
        const found = await Promise.all(asks.map((x) => fetch(`https://photon.komoot.io/api/?limit=8&q=${encodeURIComponent(x)}`, { signal: sugCtl.signal }).then((r) => r.json())));
        if ($('place').value.trim() !== q || document.activeElement !== $('place')) return; // answered too late: never open over the page
        sugItems = rankSuggestions(found.flatMap((j) => j.features || []), q);
        sugIdx = -1; drawSuggest();
      } catch { /* suggestions are optional */ }
    }, 350);
  });
  $('place').addEventListener('keydown', (e) => {
    if ($('suggest').hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sugIdx = (sugIdx + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length;
      drawSuggest(); $('place').setAttribute('aria-activedescendant', `sug${sugIdx}`);
    } else if (e.key === 'Enter' && sugIdx >= 0) { e.preventDefault(); pickSuggest(sugIdx); }
    else if (e.key === 'Escape') closeSuggest();
  });
  $('suggest').addEventListener('pointerdown', (e) => { const li = e.target.closest('li[data-i]'); if (li) { e.preventDefault(); pickSuggest(Number(li.dataset.i)); } });
  $('place').addEventListener('blur', () => setTimeout(closeSuggest, 150));

  // Several places can share a name: say which one was used, and offer the others.
  function showFound(places, i, q) {
    const p = places[i];
    setBbox(bboxFromCenter(p.lat, p.lon, Number($('side').value)));
    nameArea(q);
    const rest = places.map((x, k) => ({ ...x, k })).filter((x) => x.k !== i).slice(0, 3);
    $('found').innerHTML = `<p>${esc(t('foundAt', { p: p.label }))}</p>` + (rest.length ? `<div class="chips"><span>${esc(t('notHere'))}</span>${rest.map((x) => `<button class="chip" type="button" data-k="${x.k}">${esc(x.label)}</button>`).join('')}</div>` : '');
    $('found').hidden = false;
    $('found').querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => showFound(places, Number(b.dataset.k), q)));
  }
  $('place').addEventListener('input', () => { $('found').hidden = true; });

  $('searchForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearTimeout(sugTimer); sugCtl?.abort(); sugItems = []; closeSuggest();
    const q = $('place').value.trim();
    if (!q) return;
    const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (m) { setBbox(bboxFromCenter(Number(m[1]), Number(m[2]), Number($('side').value))); return; }
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=8&q=${encodeURIComponent(q)}`, { headers: { 'Accept-Language': { zh: 'zh-TW,en', ja: 'ja,en', es: 'es,en' }[lang] || 'en' } });
      const j = await res.json();
      if (!j.length) { toast(t('notFound')); return; }
      showFound(distinctPlaces(j), 0, q);
    } catch { toast(t('errors.network')); }
  });

  // ---------- analysis ----------
  function thresholds() {
    const k = { low: 1.5, med: 1, high: 0.6 }[$('sens').value] || 1;
    return Object.fromEntries(Object.entries(DEFAULT_THRESHOLDS).map(([key, v]) => [key, v * k]));
  }

  function friendlyError(e) {
    if (e?.code && t('errors.' + e.code) !== 'errors.' + e.code) return t('errors.' + e.code);
    console.warn("analysis error", e?.code || "", e?.message || e, e?.stack?.split("\n")[1] || "");
    if (/failed to fetch|networkerror|load failed|HTTP \d|catalogues failed|token http/i.test(e?.message || '')) return t('errors.network');
    return t('errors.generic', { msg: e?.message || String(e) });
  }

  function progress(prefix, step, frac) {
    const [box, bar, txt] = prefix ? [prefix + 'Progress', prefix + 'ProgBar', prefix + 'ProgText'] : ['progress', 'progBar', 'progText'];
    $(box).hidden = false;
    $(bar).style.width = `${Math.round(frac * 100)}%`;
    $(txt).textContent = step;
  }

  // A beam sweeps the area on the map while photos are being read: the wait shows where the work is.
  const scan = { layer: null };
  function startScan(bbox) {
    stopScan();
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    el.setAttribute('viewBox', '0 0 100 100'); el.setAttribute('preserveAspectRatio', 'none');
    el.innerHTML = `<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8ea0ff" stop-opacity="0"/><stop offset="1" stop-color="#b8c4ff" stop-opacity=".55"/></linearGradient></defs>
      <g class="beamline"><rect x="0" y="-36" width="100" height="36" fill="url(#sg)"/><path d="M0 0H100" stroke="#fff" stroke-width="2" vector-effect="non-scaling-stroke"/></g>
      <path d="M0 12V0H12M88 0H100V12M100 88V100H88M12 100H0V88" fill="none" stroke="#fff" stroke-width="3" vector-effect="non-scaling-stroke"/>`;
    scan.layer = L.svgOverlay(el, [[bbox[1], bbox[0]], [bbox[3], bbox[2]]], { className: 'scan', interactive: false }).addTo(map);
  }
  function stopScan() { if (scan.layer) map.removeLayer(scan.layer); scan.layer = null; }

  async function runAnalysis({ bbox, polygon = null, beforeDate, afterDate, windowDays, maxCloud, mode = 'optical' }) {
    if (!validBbox(bbox)) throw Object.assign(new Error('area'), { code: 'area' });
    if (!(afterDate > beforeDate)) throw Object.assign(new Error('dates'), { code: 'dates' });
    const ctrl = new AbortController();
    state.abort = ctrl;
    const steps = { search: 'stepSearch', read: 'stepRead', compare: 'stepCompare', done: 'stepDone' };
    try {
      await ensureGeoTIFF();
      if (mode === 'radar') {
        return await pipeline.analyzeRadar({
          bbox, polygon, beforeDate, afterDate, windowDays: Math.min(windowDays, 30),
          thresholdDb: { low: 4.5, med: 3.5, high: 2.5 }[$('sens').value] || 3.5, signal: ctrl.signal,
          onProgress: (s, f) => progress('', t(steps[s]), f),
        });
      }
      return await pipeline.analyze({
        bbox, polygon, beforeDate, afterDate, windowDays, maxCloud, thresholds: thresholds(), signal: ctrl.signal,
        onProgress: (s, f) => progress('', t(steps[s]), f),
      });
    } finally { if (state.abort === ctrl) state.abort = null; }
  }
  // One analysis at a time: they share the progress bar, the Cancel button and the result panel.
  function busy() {
    if (!state.abort && !state.batch) return false;
    toast(t('busyRunning'));
    return true;
  }

  $('runBtn').addEventListener('click', async () => {
    if (!state.bbox) { toast(t('areaHelp')); return; }
    if (busy()) return;
    $('runError').hidden = true; $('errActions').hidden = true;
    if (navigator.onLine === false) { $('runError').textContent = t('offline'); $('runError').hidden = false; return; }
    $('runBtn').disabled = true; $('cancelBtn').hidden = false;
    startScan(state.bbox);
    try {
      const r = await runAnalysis({
        bbox: state.bbox, polygon: state.polygon, beforeDate: $('dBefore').value, afterDate: $('dAfter').value,
        windowDays: clampNum($('win').value, 3, 90, 20), maxCloud: clampNum($('cloud').value, 0, 100, 30), mode: $('source').value,
      });
      state.result = r;
      state.activeSiteId = null;
      renderResult();
      writeHash();
      lookupName(r.bbox);
      if (isPhone()) setSheet('half');
      if (matchMedia('(max-width: 900px)').matches) setTimeout(() => $('result').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }), isPhone() ? 320 : 0);
      store.addRecent({ bbox: r.bbox, before: $('dBefore').value, after: $('dAfter').value, changedHa: r.stats.changedHa });
      renderRecent();
    } catch (e) {
      if (!(e instanceof CancelledError)) {
        $('runError').textContent = friendlyError(e); $('runError').hidden = false;
        $('errActions').hidden = false;
        $('radarBtn').hidden = !($('source').value === 'optical' && ['noBefore', 'noAfter', 'allCloud'].includes(e?.code));
        $('errActions').scrollIntoView({ block: 'center' }); // the tab bar must not cover the way out
      }
    } finally {
      stopScan();
      $('runBtn').disabled = false; $('cancelBtn').hidden = true; $('progress').hidden = true;
    }
  });
  $('cancelBtn').addEventListener('click', () => state.abort?.abort());
  $('retryBtn').addEventListener('click', () => $('runBtn').click());
  $('radarBtn').addEventListener('click', () => { $('source').value = 'radar'; $('runBtn').click(); });
  window.addEventListener('offline', () => toast(t('offline')));

  // ---------- photo stage: one large picture that flows before → after → what changed ----------
  const stage = { timer: null, left: 0 };
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function showStage(i) {
    $('stage').dataset.s = String(i);
    $('stageNav').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.s === String(i))));
  }
  function playStage() {
    clearInterval(stage.timer);
    showStage(calm() ? 2 : 0);
    if (calm()) return;
    stage.left = 8; // about three rounds, then rest on what changed
    stage.timer = setInterval(() => {
      if (document.hidden) return;
      showStage((Number($('stage').dataset.s) + 1) % 3);
      if (--stage.left <= 0) { clearInterval(stage.timer); showStage(2); }
    }, 1500);
  }
  $('stageNav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { clearInterval(stage.timer); showStage(b.dataset.s); } });
  $('stage').addEventListener('click', () => { clearInterval(stage.timer); showStage((Number($('stage').dataset.s) + 1) % 3); });
  /** Count a figure up to its value once. */
  function countUp(el, v, digits) {
    if (calm() || !(v > 0)) { el.textContent = fmt(v, digits); return; }
    const t0 = performance.now(), step = (now) => { const k = Math.min(1, (now - t0) / 1100); el.textContent = fmt(v * (1 - (1 - k) ** 4), digits); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  function drawRgba(canvas, rgba, w, h) {
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
    return canvas;
  }

  function changeOnAfter(r) {
    const base = imgOf(r, r.afterBands);
    const ov = classOverlay(r.classes, 255, true);
    for (let i = 0; i < r.classes.length; i++) {
      const gone = r.classes[i] === 0 || r.classes[i] >= 254, a = gone ? 0 : ov[i * 4 + 3] / 255;
      for (let c = i * 4; c < i * 4 + 3; c++) base[c] = ov[c] * a + base[c] * 0.55 * (1 - a);
    }
    return base;
  }

  /** Dark roofs and tarmac look like panels from space, so panel figures appear only where the place is known to be solar. */
  const solarHere = (b) => store.sites.some((x) => x.type === 'solar' && areaKey(x.bbox) === areaKey(b)) || PRESETS.some((p) => p.type === 'solar' && [p.name, p.zh].includes(areaName(b)));
  function renderResult() {
    const r = state.result;
    if (!r) return;
    $('layerPv').closest('label').hidden = !solarHere(r.bbox);
    if (!solarHere(r.bbox)) $('layerPv').checked = false;
    const s = r.stats;
    $('resultEmpty').hidden = true; $('resultBody').hidden = false;
    $('rChanged').textContent = shortHa(s.changedHa);
    $('rChangedPct').textContent = `${fmt(s.changedPct, 1)}%`;
    $('rInfra').textContent = shortHa(s.infraHa);
    const cf = confidence(r);
    $('rConf').innerHTML = `${esc(t('conf.title'))}<span class="lvl ${cf.level}">${esc(t('conf.' + cf.level))}</span>` +
      (cf.reasons.length ? `<ul>${cf.reasons.map((k) => `<li>${esc(t('conf.' + k))}</li>`).join('')}</ul>` : '');
    const rows = r.mode === 'radar'
      ? [['radarUp', 6, s.byClassHa.radarUp], ['radarDown', 7, s.byClassHa.radarDown]]
      : [['built', 1, s.byClassHa.built], ['maybe', 8, s.byClassHa.maybe || 0], ['vegLoss', 2, s.byClassHa.vegLoss], ['vegGain', 3, s.byClassHa.vegGain],
        ['water', 4, s.byClassHa.water], ['other', 5, s.byClassHa.other]];
    const max = Math.max(0.0001, ...rows.map((x) => x[2]));
    $('rBars').innerHTML = rows.filter((x) => x[2] >= 0.05).map(([k, c, v]) => {
      const col = `rgb(${CLASS_COLORS[c].join(',')})`;
      return `<div class="barrow"><span class="sw" style="background:${col}"></span><span>${esc(t(k))}</span><b>${esc(shortHa(v))}</b><span class="track"><i style="width:${(v / max) * 100}%;background:${col}"></i></span></div>`;
    }).join('') + `<div class="barrow"><span class="sw" style="background:#787878"></span><span>${esc(t('invalid'))}</span><b>${fmt(100 - s.validPct, 0)}%</b></div>`.repeat(s.validPct < 98 ? 1 : 0);
    const kv = [
      ...(r.mode === 'radar' ? [
        [t('scene') + ' · ' + t('before'), `${niceDate(r.before.date)} · ${t('orbit')} ${r.before.orbit}${r.before.passes > 1 ? ' · ' + t('passes', { n: r.before.passes }) : ''}`],
        [t('scene') + ' · ' + t('after'), `${niceDate(r.after.date)} · ${t('orbit')} ${r.after.orbit}${r.after.passes > 1 ? ' · ' + t('passes', { n: r.after.passes }) : ''}`],
        [t('validPx'), `${fmt(s.validPct, 0)}% · ${shortHa(s.validHa)}`],
        [t('vvDb'), `${fmt(s.vvBeforeDb, 1)} → ${fmt(s.vvAfterDb, 1)} dB`],
      ] : [
        [t('scene') + ' · ' + t('before'), `${niceDate(r.before.date)} · ${fmt(r.before.cloud, 0)}% ${t('cloud')} · ${fmt(r.before.clearPct, 0)}% ${t('clearScenes')}`],
        [t('scene') + ' · ' + t('after'), `${niceDate(r.after.date)} · ${fmt(r.after.cloud, 0)}% ${t('cloud')} · ${fmt(r.after.clearPct, 0)}% ${t('clearScenes')}`],
        [t('validPx'), `${fmt(s.validPct, 0)}% · ${shortHa(s.validHa)}`],
        ...(r.confirmDate ? [[t('confirmPhoto'), niceDate(r.confirmDate)]] : []),
        ...(r.earlierDate ? [[t('earlierPhoto'), niceDate(r.earlierDate)]] : []),
        [t('ndvi'), `${fmt(s.ndviBefore, 3)} → ${fmt(s.ndviAfter, 3)}`],
        [t('ndbi'), `${fmt(s.ndbiBefore, 3)} → ${fmt(s.ndbiAfter, 3)}`],
        ...(solarHere(r.bbox) ? [[t('pvStat'), `${t('pvNew')} ${shortHa(s.newPvHa)}`]] : []),
        ...(solarHere(r.bbox) && s.newPvHa >= 1 ? [[t('estCapacity'), `≈ ${fmt(capacityMw(s.newPvHa).mid, 0)} MW (${fmt(capacityMw(s.newPvHa).lo, 0)}–${fmt(capacityMw(s.newPvHa).hi, 0)})`]] : []),
      ]),
      ...(r.polygon ? [[t('drawPolygon'), shortHa(ringAreaHa(r.polygon))]] : []),
      [t('catalogue'), r.provider],
      ['ID', `${r.before.id} / ${r.after.id}`],
    ];
    $('rKv').innerHTML = kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
    drawRgba($('cBefore'), imgOf(r, r.beforeBands), r.width, r.height);
    drawRgba($('cAfter'), imgOf(r, r.afterBands), r.width, r.height);
    drawRgba($('cChange'), changeOnAfter(r), r.width, r.height);
    $('capBefore').innerHTML = `${esc(t('before'))}<b>${esc(monthOf(r.before.date))}</b>`;
    $('capChange').innerHTML = `<b>${esc(t('layerChange'))}</b>`;
    $('capAfter').innerHTML = `${esc(t('after'))}<b>${esc(monthOf(r.after.date))}</b>`;
    renderHotspots(); renderSpots();
    $('rSummary').hidden = false;
    const v = r.mode === 'radar' ? s.changedHa : s.infraHa, big = r.mode === 'radar' ? s.changedPct >= 1 : s.infraPct >= 0.5;
    $('rHero').hidden = !big;
    if (big) {
      const vs = v / 0.714 >= 1.5 ? plainHa(v).replace(/^.*?[（(]/, '').replace(/[）)]\s*$/, '') : '';
      $('rHero').innerHTML = `<b></b><span>${esc(t('haWord'))} · ${esc(t(r.mode === 'radar' ? 'changed' : 'builtShare'))}<small>${esc(vs)}</small></span>`;
      $('rHero').style.setProperty('--n', fmt(v, v < 10 ? 1 : 0).length);
      if (state.heroFor === r) $('rHero').firstChild.textContent = fmt(v, v < 10 ? 1 : 0); else countUp($('rHero').firstChild, v, v < 10 ? 1 : 0);
    }
    if (state.heroFor !== r) { state.heroFor = r; playStage(); }
    const when = { b: niceDate(r.before.date), a: niceDate(r.after.date) };
    const rest = rows.filter(([k]) => k !== 'built' && k !== 'maybe').sort((x, y) => y[2] - x[2])[0];
    $('rSummary').textContent = r.mode === 'radar'
      ? t(s.changedPct < 1 ? 'sumNone' : 'sumRadar', { ...when, ha: plainHa(s.changedHa) })
      : t(s.infraPct < 0.5 ? 'sumNone' : 'sumBuilt', { ...when, ha: plainHa(s.infraHa) }) + (rest[2] > s.infraHa && rest[2] / Math.max(1e-6, s.validHa) > 0.02 ? joint() + t('sumOther', { cls: t(rest[0]).toLowerCase(), ha: shortHa(rest[2]) }) : '')
        + (s.byClassHa.maybe >= 1 && s.byClassHa.maybe / Math.max(1e-6, s.validHa) >= 0.003 ? joint() + t('sumMaybe', { ha: shortHa(s.byClassHa.maybe) }) : '');
    renderMapStat();
    renderOverlays();
  }

  function renderMapStat() {
    const r = state.result;
    if (!r) return;
    // Nothing found is not an alert, so the map carries a badge only when there is something to report.
    $('mapStat').hidden = r.mode === 'radar' ? r.stats.changedPct < 1 : r.stats.infraPct < 0.5;
    document.body.classList.add('has-result');
    const v = r.mode === 'radar' ? r.stats.changedHa : r.stats.infraHa;
    $('mapStat').innerHTML = `<b>${esc(fmt(v, v < 10 ? 1 : 0))} ${esc(t('haWord'))}</b>${esc(t(r.mode === 'radar' ? 'changed' : 'builtShare'))}`;
  }
  /** The largest new patches, before and after side by side, with a way to see each in finer imagery. */
  function renderSpots() {
    const r = state.result, w = r.width, h = r.height, cellHa = r.stats.validHa / Math.max(1, r.stats.pixels * r.stats.validPct / 100);
    r.spots ||= r.mode === 'radar' ? [] : patches(r.classes, w, 1).filter((p) => p.length * cellHa >= 0.15).sort((a, b) => b.length - a.length).slice(0, 3).map((p) => {
      let x0 = w, x1 = 0, y0 = h, y1 = 0;
      for (const i of p) { const x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const side = Math.min(w, h, Math.max(48, Math.round(1.5 * Math.max(x1 - x0, y1 - y0) + 8))), at = (a, b, max) => Math.max(0, Math.min(max - side, Math.round((a + b) / 2 - side / 2)));
      const [lon, lat] = linearLonLat(r.bbox)((x0 + x1) / 2, (y0 + y1) / 2, w, h);
      return { x: at(x0, x1, w), y: at(y0, y1, h), side, ha: p.length * cellHa, lat, lon };
    });
    $('spots').hidden = !r.spots.length;
    $('spotList').innerHTML = r.spots.map((p, i) => `<article class="spot"><div class="pair"><figure><canvas data-i="${i}" data-c="cBefore"></canvas><figcaption>${esc(t('before'))}</figcaption></figure><figure><canvas data-i="${i}" data-c="cAfter"></canvas><figcaption>${esc(t('after'))}</figcaption></figure></div>
      <div class="cap"><b>${esc(shortHa(p.ha))}</b><a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/@${p.lat.toFixed(5)},${p.lon.toFixed(5)},17z/data=!3m1!1e3">${esc(t('seeClose'))}</a></div></article>`).join('');
    $('spotList').querySelectorAll('canvas').forEach((c) => {
      const p = r.spots[c.dataset.i]; c.width = c.height = 320; c.setAttribute('role', 'img'); c.setAttribute('aria-label', t(c.dataset.c === 'cBefore' ? 'before' : 'after'));
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage($(c.dataset.c), p.x, p.y, p.side, p.side, 0, 0, 320, 320);
    });
    // A quiet year is not a dead end: offer a longer look.
    const years = (Date.parse(r.after.date) - Date.parse(r.before.date)) / 315576e5;
    $('tryFive').hidden = !(r.mode !== 'radar' && r.stats.infraPct < 0.5 && years < 4);
    $('tryFive').textContent = t('tryFive');
    $('storyBtn').hidden = r.mode === 'radar' || r.stats.infraPct < 0.5;
  }
  $('tryFive').addEventListener('click', () => { document.querySelector('[data-q="5"]').click(); $('runBtn').click(); });

  function renderHotspots() {
    const r = state.result;
    if (!r.hotspots) {
      const cellHa = r.stats.validHa / Math.max(1, r.stats.pixels * r.stats.validPct / 100);
      const toLL = linearLonLat(r.bbox);
      r.hotspots = (r.rawHotspots || hotspots(r.classes, r.width, r.height, 4, 12)).map((h) => ({
        ...h, areaHa: h.pixels * cellHa,
        bounds: [toLL(h.x0, h.y1, r.width, r.height), toLL(h.x1, h.y0, r.width, r.height)].map(([lon, lat]) => [lat, lon]),
      }));
    }
    const keys = { 1: 'built', 2: 'vegLoss', 3: 'vegGain', 4: 'water', 5: 'other', 6: 'radarUp', 7: 'radarDown' };
    $('rHotEmpty').hidden = r.hotspots.length > 0;
    $('rHot').innerHTML = r.hotspots.map((h, i) => `<li><button type="button" data-i="${i}" title="${esc(t('hotspotZoom'))}">
      <span class="rk" style="background:rgb(${CLASS_COLORS[h.cls].join(',')})">${i + 1}</span><span>${esc(t(keys[h.cls]))}</span><b>${esc(shortHa(h.areaHa))}</b></button></li>`).join('');
  }
  let hotRect = null;
  $('rHot').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    const h = b && state.result?.hotspots?.[b.dataset.i];
    if (!h) return;
    if (hotRect) map.removeLayer(hotRect);
    hotRect = L.rectangle(h.bounds, { color: '#1f3cff', weight: 3, fill: false }).addTo(map);
    map.fitBounds(h.bounds, { padding: [80, 80], maxZoom: 17 });
    revealMap();
  });

  function renderOverlays() {
    const r = state.result;
    Object.values(overlays).forEach((o) => o && map.removeLayer(o));
    if (!r) return;
    const bounds = [[r.bbox[1], r.bbox[0]], [r.bbox[3], r.bbox[2]]];
    const op = Number($('opacity').value);
    const tmp = document.createElement('canvas');
    overlays.before = L.imageOverlay(drawRgba(tmp, imgOf(r, r.beforeBands), r.width, r.height).toDataURL(), bounds, { opacity: op });
    overlays.after = L.imageOverlay(drawRgba(tmp, imgOf(r, r.afterBands), r.width, r.height).toDataURL(), bounds, { opacity: op });
    overlays.change = L.imageOverlay(drawRgba(tmp, classOverlay(r.classes, 200, true), r.width, r.height).toDataURL(), bounds, { opacity: op, className: 'pix' });
    overlays.pv = r.pv ? L.imageOverlay(drawRgba(tmp, pvOverlay(r.pv), r.width, r.height).toDataURL(), bounds, { opacity: op }) : null;
    applyLayerToggles();
    if (r.polygon) setPolygon(r.polygon, true); else setBbox(r.bbox, true);
  }
  // Blink comparator: alternate before/after in place so change pops out (as astronomers do).
  let blinkTimer = null, blinkShowAfter = true;
  function stopBlink() { clearInterval(blinkTimer); blinkTimer = null; }
  function blinkTick() {
    const r = state.result;
    if (!r || !overlays.after) return;
    blinkShowAfter = !blinkShowAfter;
    overlays.after.setOpacity(blinkShowAfter ? Number($('opacity').value) : 0);
    $('mapStat').hidden = false;
    $('mapStat').innerHTML = `<b>${esc(blinkShowAfter ? r.after.date : r.before.date)}</b>${esc(t(blinkShowAfter ? 'after' : 'before'))}`;
    $('mapStat').classList.toggle('blink-before', !blinkShowAfter);
  }
  function startBlink() {
    stopBlink();
    blinkShowAfter = false;
    blinkTick();
    blinkTimer = setInterval(blinkTick, Number($('blinkSpeed').value));
  }
  function applyLayerToggles() {
    for (const k of ['before', 'after', 'change', 'pv']) overlays[k] && map.removeLayer(overlays[k]);
    stopBlink();
    $('mapStat').classList.remove('blink-before');
    if (onFleet()) return;
    const blink = $('layerBlink').checked;
    $('blinkSeg').hidden = !blink;
    if (($('layerBefore').checked || blink) && overlays.before) overlays.before.addTo(map);
    if (($('layerAfter').checked || blink) && overlays.after) { overlays.after.setOpacity(Number($('opacity').value)); overlays.after.addTo(map); }
    if (blink && overlays.after) startBlink();
    else if (state.result) renderMapStat();
    if ($('layerChange').checked && overlays.change) overlays.change.addTo(map);
    if ($('layerPv').checked && overlays.pv) overlays.pv.addTo(map);
  }
  ['layerChange', 'layerPv', 'layerNone', 'layerBefore', 'layerAfter', 'layerBlink'].forEach((id) => $(id).addEventListener('change', applyLayerToggles));
  $('blinkSpeed').addEventListener('input', () => { if (blinkTimer) startBlink(); });
  $('toolToggle').addEventListener('click', () => {
    const open = $('mapTools').classList.toggle('open');
    $('toolToggle').setAttribute('aria-expanded', String(open));
  });
  L.DomEvent.disableClickPropagation($('toolToggle'));
  ['blinkSpeed', 'opacity'].forEach((id) => L.DomEvent.disableClickPropagation($(id)));
  L.DomEvent.disableClickPropagation(document.querySelector('.maptools'));
  $('opacity').addEventListener('input', () => Object.values(overlays).forEach((o) => o?.setOpacity(Number($('opacity').value))));

  // ---------- exports ----------
  function download(name, data, type) {
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const baseName = () => safeFileName(`gridsight ${state.result.before.date} ${state.result.after.date}`);
  $('expCsv').addEventListener('click', () => state.result && download(baseName() + '.csv', '﻿' + toCsv([resultRow(store.getSite(state.activeSiteId), state.result)]), 'text/csv'));
  $('expGeo').addEventListener('click', () => state.result && download(baseName() + '.geojson', JSON.stringify(toGeoJson(state.result, linearLonLat(state.result.bbox))), 'application/geo+json'));
  $('expPng').addEventListener('click', () => state.result && reportCanvas().toBlob((b) => download(baseName() + '.png', b)));
  // ---------- share: a picture card with the link ----------
  function shareCanvas(name) {
    const r = state.result, W = 1080, H = 1350, P = 60, ph = 465;
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d');
    const head = (px, w = 800) => { g.font = `${w} ${px}px "Schibsted Grotesk", system-ui, sans-serif`; }, text = (px, w = 400) => { g.font = `${w} ${px}px "IBM Plex Sans", system-ui, sans-serif`; };
    const fit = (str, max, px, min, f) => { let k = px; f(k); while (g.measureText(str).width > max && k > min) { k -= 2; f(k); } let out = str; while (g.measureText(out).width > max && out.length > 4) out = `${out.slice(0, -2).trimEnd()}…`; return out; };
    g.fillStyle = '#070a16'; g.fillRect(0, 0, W, H);
    const sky = g.createRadialGradient(W / 2, -100, 40, W / 2, -100, 900); sky.addColorStop(0, '#24327a'); sky.addColorStop(1, 'rgba(7,10,22,0)');
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    g.fillStyle = '#93a4ff'; head(34); g.fillText('GridSight', P, 96);
    g.fillStyle = '#f1f3ff'; const title = fit(name || t('newPlace'), W - P * 2, 66, 40, (k) => head(k)); g.fillText(title, P, 196);
    g.fillStyle = '#a5adcf'; text(32); g.fillText(`${niceDate(r.before.date)}  →  ${niceDate(r.after.date)}`, P, 252);
    [[$('cBefore'), t('before'), r.before.date], [$('cAfter'), t('after'), r.after.date]].forEach(([cv, label, d], i) => {
      const x = P + i * (ph + 30), y = 306, k = Math.min(cv.width, cv.height);
      g.save(); g.beginPath(); if (g.roundRect) g.roundRect(x, y, ph, ph, 32); else g.rect(x, y, ph, ph); g.clip();
      g.imageSmoothingQuality = 'high'; g.drawImage(cv, (cv.width - k) / 2, (cv.height - k) / 2, k, k, x, y, ph, ph); g.restore();
      g.fillStyle = '#f1f3ff'; text(28, 600); g.fillText(`${label} · ${monthOf(d)}`, x, y + ph + 46);
    });
    const radar = r.mode === 'radar', v = radar ? r.stats.changedHa : r.stats.infraHa, big = radar ? r.stats.changedPct >= 1 : r.stats.infraPct >= 0.5;
    if (big) {
      const n = fmt(v, v < 10 ? 1 : 0);
      g.fillStyle = '#ff8a5c'; head(210); g.shadowColor = 'rgba(255,110,50,.5)'; g.shadowBlur = 60; g.fillText(n, P - 8, 1085); g.shadowBlur = 0;
      const x = P + g.measureText(n).width + 24, max = W - P - x;
      g.fillStyle = '#f1f3ff';
      if (max > 260) {
        g.fillText('', 0, 0); const l1 = fit(t('haWord'), max, 48, 26, (k) => head(k, 600)); g.fillText(l1, x, 985);
        const l2 = fit(t(radar ? 'changed' : 'builtShare'), max, 48, 26, (k) => head(k, 600)); g.fillText(l2, x, 1043);
        g.fillStyle = '#a5adcf'; const l3 = fit(plainHa(v).replace(/^.*?[（(]/, '').replace(/[）)]\s*$/, ''), max, 32, 20, (k) => text(k)); if (v / 0.714 >= 1.5) g.fillText(l3, x, 1090);
      } else { const l = fit(`${t('haWord')} · ${t(radar ? 'changed' : 'builtShare')}`, W - P * 2, 44, 26, (k) => head(k, 600)); g.fillText(l, P, 1150); }
    } else { g.fillStyle = '#f1f3ff'; const l = fit(t('ok'), W - P * 2, 84, 40, (k) => head(k)); g.fillText(l, P, 1030); }
    g.fillStyle = '#2b3356'; g.fillRect(P, 1210, W - P * 2, 2);
    g.fillStyle = '#a5adcf'; const foot = fit(`${t('tagline')} · ${location.host}${location.pathname.replace(/index\.html$/, '')}`, W - P * 2, 26, 18, (k) => text(k)); g.fillText(foot, P, 1262);
    const src = fit(t('footer'), W - P * 2, 21, 14, (k) => text(k)); g.fillText(src, P, 1300);
    return c;
  }
  $('copyLink').addEventListener('click', async () => {
    if (!state.result) return;
    writeHash();
    const r = state.result, url = `${location.href}&go=1${r.mode === 'radar' ? '&m=radar' : ''}`, name = areaName(r.bbox);
    const blob = await new Promise((res) => shareCanvas(name).toBlob(res, 'image/png'));
    const file = blob && typeof File === 'function' ? new File([blob], `${safeFileName(name || 'gridsight')}.png`, { type: 'image/png' }) : null;
    const data = { title: name || 'GridSight', text: `${$('rSummary').textContent} ${url}`, files: [file] };
    if (file && navigator.canShare?.(data)) {
      try { await navigator.share(data); return; } catch (e) { if (e?.name === 'AbortError') return; } // closed by the visitor
    }
    try { await navigator.clipboard.writeText(url); toast(t('linkCopied')); } catch { toast(url); }
  });

  function reportCanvas() {
    const r = state.result, s = r.stats;
    const W = 1500, H = 820, pad = 40, img = 440;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#1f3cff'; g.fillRect(0, 0, W, 96);
    g.fillStyle = '#ff5a1f'; g.fillRect(0, 96, W, 6);
    g.fillStyle = '#ffffff'; g.font = '800 34px "Schibsted Grotesk", sans-serif';
    g.fillText('GridSight', pad, 60);
    g.font = '500 18px "IBM Plex Sans", sans-serif';
    g.fillText(`${r.before.date} → ${r.after.date}   ·   ${r.bbox.map((v) => v.toFixed(4)).join(', ')}`, 240, 58);
    const panels = [[$('cBefore'), `${t('before')} ${r.before.date}`], [$('cAfter'), `${t('after')} ${r.after.date}`], [$('cChange'), t('layerChange')]];
    panels.forEach(([cv, label], i) => {
      const x = pad + i * (img + 30), y = 130;
      g.imageSmoothingEnabled = false;
      g.drawImage(cv, x, y, img, img);
      g.fillStyle = '#0d0f1c'; g.font = '600 18px "IBM Plex Sans", sans-serif'; g.fillText(label, x, y + img + 28);
    });
    const y0 = 650;
    g.font = '700 40px "IBM Plex Mono", monospace';
    g.fillText(`${fmt(s.changedHa, 1)} ha  ·  ${fmt(s.changedPct, 1)}%`, pad, y0 + 20);
    g.font = '500 17px "IBM Plex Sans", sans-serif';
    const items = r.mode === 'radar' ? [[6, 'radarUp', s.byClassHa.radarUp], [7, 'radarDown', s.byClassHa.radarDown]] : [[1, 'built', s.byClassHa.built], [2, 'vegLoss', s.byClassHa.vegLoss], [3, 'vegGain', s.byClassHa.vegGain], [4, 'water', s.byClassHa.water], [5, 'other', s.byClassHa.other]];
    items.forEach(([cid, k, v], i) => {
      const x = pad + i * 290, y = y0 + 70;
      g.fillStyle = `rgb(${CLASS_COLORS[cid].join(',')})`; g.fillRect(x, y - 14, 16, 16);
      g.fillStyle = '#0d0f1c'; g.fillText(`${t(k)}: ${fmt(v, 1)} ha`, x + 24, y);
    });
    g.fillStyle = '#4d5470'; g.font = '14px "IBM Plex Sans", sans-serif';
    g.fillText(`${t('validPx')} ${fmt(s.validPct, 0)}%  ·  ${r.provider}  ·  ${t('footer')}`, pad, H - 24);
    return c;
  }

  // ---------- share link ----------
  function writeHash() {
    if (!state.bbox) return;
    const p = new URLSearchParams({ bbox: state.bbox.map((v) => v.toFixed(5)).join(','), b: $('dBefore').value, a: $('dAfter').value });
    history.replaceState(null, '', `#analyze?${p}`);
  }
  function readHashParams() {
    const h = location.hash.slice(1);
    const q = h.includes('?') ? h.slice(h.indexOf('?') + 1) : '';
    const p = new URLSearchParams(q);
    const b = parseBboxString(p.get('bbox') || '');
    if (b && validBbox(b)) { setBbox(b); if (p.get('m') === 'radar') $('source').value = 'radar'; if (p.get('go') === '1') setTimeout(() => $('runBtn').click(), 300); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(p.get('b') || '')) $('dBefore').value = p.get('b');
    if (/^\d{4}-\d{2}-\d{2}$/.test(p.get('a') || '')) $('dAfter').value = p.get('a');
  }

  // ---------- sites ----------
  function renderTypeOptions() {
    $('fType').innerHTML = SITE_TYPES.map((k) => `<option value="${k}">${esc(t('types.' + k))}</option>`).join('');
  }
  $('saveSiteBtn').addEventListener('click', () => {
    if (!state.result) return;
    const known = areaName(state.result.bbox), preset = PRESETS.find((p) => known && [p.name, p.zh].includes(known));
    const filler = `${t('newPlace')} ${store.sites.length + 1}`;
    $('fName').value = known || filler;
    if (!known) lookupName(state.result.bbox).then((n) => { if (n && $('siteDlg').open && $('fName').value === filler) $('fName').value = n; });
    $('fType').value = preset?.type || 'other';
    $('fThr').value = '5';
    $('fBase').value = state.result.before.date;
    $('fNotes').value = '';
    state.editingId = null;
    $('siteDlgTitle').textContent = t('saveSite');
    $('siteDlg').showModal();
  });
  // From an answer straight to its history: keep the place (at least five years back), open it and start.
  $('storyBtn').addEventListener('click', async () => {
    const r = state.result;
    if (!r || busy()) return;
    let site = store.sites.find((x) => areaKey(x.bbox) === areaKey(r.bbox));
    if (!site) {
      $('storyBtn').disabled = true;
      const name = await lookupName(r.bbox).catch(() => ''); $('storyBtn').disabled = false;
      if (state.result !== r) return;
      const y = new Date(); y.setFullYear(y.getFullYear() - 5);
      const long = r.before.date <= ymd(new Date(y.getTime() + 60 * 864e5)), preset = PRESETS.find((p) => [p.name, p.zh].includes(name));
      site = store.addSite({ name: name || `${t('newPlace')} ${store.sites.length + 1}`, type: preset?.type || 'other', bbox: r.bbox, polygon: r.polygon, threshold: 5, baselineDate: long ? r.before.date : ymd(y) });
      if (long) store.addCheck(site.id, checkRecord(r, site));
      renderSites();
    }
    location.hash = `#site?id=${site.id}`;
    setTimeout(() => { $('buildCard').scrollIntoView({ block: 'start' }); if (!store.getSite(site.id)?.build && dossierId() === site.id) $('bdRun').click(); }, 350);
  });
  $('siteDlg').addEventListener('close', () => {
    const editing = state.editingId;
    state.editingId = null;
    $('siteDlgTitle').textContent = t('saveSite');
    if ($('siteDlg').returnValue !== 'save') return;
    if (editing) {
      store.updateSite(editing, { name: $('fName').value.trim() || 'Site', type: $('fType').value, threshold: Number($('fThr').value), baselineDate: $('fBase').value || null, notes: $('fNotes').value });
      renderSites();
      if (document.body.dataset.view === 'site') renderDossier();
      return;
    }
    if (!state.result) return;
    const site = store.addSite({
      name: $('fName').value.trim() || 'Site', type: $('fType').value, bbox: state.result.bbox, polygon: state.result.polygon, mode: state.result.mode || 'optical',
      threshold: Number($('fThr').value), baselineDate: $('fBase').value || state.result.before.date, notes: $('fNotes').value,
    });
    store.addCheck(site.id, checkRecord(state.result, site));
    state.activeSiteId = site.id;
    renderSites();
    toast(`${site.name} ✓`);
  });

  function thumbFrom(canvas, size = 112) {
    try {
      const k = size / Math.max(canvas.width, canvas.height);
      const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(canvas.width * k)), height: Math.max(1, Math.round(canvas.height * k)) });
      c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.72);
    } catch { return null; }
  }
  function checkRecord(r, site) {
    return {
      infraHa: round(r.stats.infraHa ?? r.stats.changedHa, 2), newPvHa: site?.type === 'solar' ? round(r.stats.newPvHa ?? 0, 2) : 0,
      thumb: r === state.result ? thumbFrom($('cChange')) : null,
      before: r.before.date, after: r.after.date, beforeId: r.before.id, afterId: r.after.id,
      ...(r.stats.infraPct != null ? { builtPct: round(r.stats.infraPct, 3) } : {}), v: METHOD,
      changedPct: round(r.stats.changedPct, 3), changedHa: round(r.stats.changedHa, 2), validPct: round(r.stats.validPct, 1),
      ...(r.stats.byClassHa.maybe >= 0.5 ? { maybeHa: round(r.stats.byClassHa.maybe, 1) } : {}),
      built: round(r.stats.byClassHa.built ?? r.stats.byClassHa.radarUp ?? 0, 2), mode: r.mode || 'optical', alert: shouldAlert(r.stats, site.threshold, 40, site.recheck ? null : site.ackPct),
    };
  }

  function sparkline(hist) {
    const pts = hist.filter((h) => Number.isFinite(levelOf(h))).slice(-20);
    if (pts.length < 2) return '';
    const max = Math.max(1, ...pts.map((p) => levelOf(p)));
    const d = pts.map((p, i) => `${(i / (pts.length - 1)) * 100},${34 - (levelOf(p) / max) * 30}`).join(' ');
    return `<svg class="spark" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true"><polyline points="${d}" fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
  }

  const fleetLayer = L.layerGroup();
  const STATUS_COLOR = { alert: '#ff5a1f', due: '#c98a00', new: '#8a90a8', ok: '#1f3cff' };
  function kpiTile(label, value, sub = '', tone = '') {
    return `<div class="kpi ${tone}"><span>${esc(label)}</span><b>${value}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
  }
  /** One plain sentence about a saved place. */
  function sayBuilt(s) {
    const c = lastCheck(s);
    if (!c) return t('cardNew');
    const ha = c.infraHa ?? c.changedHa ?? 0;
    return t(ha < 0.5 ? 'cardNone' : c.mode === 'radar' ? 'cardRadar' : 'cardBuilt', { ha: plainHa(ha), d: niceDate(c.before) }) + (c.maybeHa >= 1 ? joint() + t('sumMaybe', { ha: shortHa(c.maybeHa) }) : '');
  }
  const PAGE = 24;
  state.listLimit = PAGE;
  function renderSites() {
    const all = store.sites;
    const k = fleetKpis(all, Date.now(), dueDays());
    const old = all.filter((x) => x.recheck).length;
    $('recheckNote').hidden = !old; $('recheckNote').textContent = t('recheckNote', { n: old });
    $('sitesEmpty').hidden = all.length > 0;
    document.body.classList.toggle('no-places', !all.length);
    $('siteFilterField').hidden = all.length < 4;
    $('fleetFold').hidden = $('fleetSay').hidden = all.length === 0;
    $('checkAllBtn').hidden = all.length === 0;
    const todo = k.due;
    $('fleetSay').textContent = [k.alerts ? t('sayNew', { n: k.alerts }) : '', todo ? t('sayDue', { n: todo }) : ''].filter(Boolean).join(t('sayJoin')) || t('sayOk');
    $('kpis').innerHTML = [
      kpiTile(t('kpiSites'), esc(fmt(k.count, 0)), `${fmt(k.checked, 0)} ✓`),
      kpiTile(t('kpiAlerts'), esc(fmt(k.alerts, 0)), '', k.alerts ? 'kpi-hot' : ''),
      kpiTile(t('kpiDue'), esc(fmt(k.due, 0))),
      kpiTile(t('kpiInfra'), `${esc(fmt(k.infraHa, 0))}<i> ${esc(t('haWord'))}</i>`),
      kpiTile(t('kpiMw'), `≈ ${esc(fmt(k.mw.mid, 0))}<i> MW</i>`, `${fmt(k.mw.lo, 0)}–${fmt(k.mw.hi, 0)} MW · ${t('mwNote')}`),
    ].join('');
    const stLabel = { alert: 'stAlert', due: 'stDue', new: 'stNew', ok: 'stOk' };
    const counts = statusCounts(all, k);
    if (state.fleetStatus !== 'all' && !counts[state.fleetStatus]) state.fleetStatus = 'all';
    $('statusChips').innerHTML = ['all', ...STATUS_FILTERS].filter((st) => st === 'all' || counts[st]).map((st) =>
      `<button type="button" class="chip" data-st="${st}" aria-pressed="${state.fleetStatus === st}">${esc(t(st === 'all' ? 'filterAll' : stLabel[st]))}<b>${esc(fmt(counts[st], 0))}</b></button>`).join('');
    const types = [...new Set(all.map((s) => s.type))];
    if (state.fleetType && !types.includes(state.fleetType)) state.fleetType = '';
    $('typeFilter').innerHTML = `<option value="">${esc(t('filterAllTypes'))}</option>` +
      SITE_TYPES.filter((ty) => types.includes(ty)).map((ty) => `<option value="${ty}"${ty === state.fleetType ? ' selected' : ''}>${esc(t('types.' + ty))}</option>`).join('');
    $('typeFilter').hidden = types.length < 2;
    const matched = filterSites(sortSites(fleetOrder(all, k), $('siteSort').value), k, { q: $('siteFilter').value, status: state.fleetStatus, type: state.fleetType, typeLabel: (ty) => t('types.' + ty) });
    const sites = matched.slice(0, state.listLimit);
    $('filterCount').textContent = matched.length < all.length ? t('filterShowing', { n: matched.length, total: all.length }) : '';
    const rest = matched.length - sites.length;
    $('moreSites').hidden = rest <= 0;
    $('moreSites').textContent = t('showMore', { n: Math.min(PAGE, rest), total: rest });
    $('sitesList').innerHTML = sites.map((s) => {
      const last = lastCheck(s);
      const st = k.statuses[s.id];
      const thumb = last?.thumb ? `<img class="thumb" src="${esc(last.thumb)}" alt="" loading="lazy">` : `<div class="thumb ph" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg></div>`;
      const act = st === 'alert' ? ['ack', 'ack'] : st === 'ok' ? null : ['check', 'checkNow'];
      return `<li class="site st-${st}" data-id="${esc(s.id)}">
        <a class="thumblink" href="#site?id=${encodeURIComponent(s.id)}" tabindex="-1" aria-hidden="true">${thumb}</a>
        <div class="sbody">
          <span class="chip st-${st}">${esc(t(stLabel[st]))}</span>
          <h3><a href="#site?id=${encodeURIComponent(s.id)}"><span>${esc(s.name)}</span></a></h3>
          <p class="status${s.alert ? ' bad' : ''}">${esc(sayBuilt(s))}</p>
          <div class="actions">
            ${act ? `<button class="btn${act[0] === 'check' ? ' primary' : ''}" type="button" data-act="${act[0]}">${esc(t(act[1]))}</button>` : ''}
            <details class="more"><summary class="btn dots" aria-label="${esc(t('moreActions'))}">⋯</summary><div class="menu">
              ${act?.[0] === 'check' ? '' : `<button type="button" data-act="check">${esc(t('checkNow'))}</button>`}
              <button type="button" data-act="locate">${esc(t('locate'))}</button>
              <button type="button" data-act="open">${esc(t('openInMap'))}</button>
              <button type="button" data-act="report">${esc(t('report'))}</button>
              <button type="button" data-act="edit">${esc(t('editSite'))}</button>
              <button type="button" class="danger" data-act="del">${esc(t('del'))}</button>
            </div></details>
          </div>
        </div></li>`;
    }).join('');
    $('alertBadge').hidden = k.alerts === 0;
    $('alertBadge').textContent = String(k.alerts);
    // The same count on the home-screen icon, where the system supports it.
    if (k.alerts) navigator.setAppBadge?.(k.alerts).catch(() => {}); else navigator.clearAppBadge?.().catch(() => {});
    $('autoCheckRow').hidden = all.length === 0;
    $('autoCheck').checked = !!store.settings.autoCheck;
    $('dueRow').hidden = all.length === 0;
    $('dueDays').innerHTML = DUE_CHOICES.map((d) => `<option value="${d}"${d === dueDays() ? ' selected' : ''}>${esc(t('nDays', { n: d }))}</option>`).join('');
    const feed = activityFeed(all, 8);
    $('feedCard').hidden = feed.length === 0;
    $('feed').innerHTML = feed.map(({ site: s2, check: c }) => `<li><a href="#site?id=${encodeURIComponent(s2.id)}">
      <time>${esc(String(c.checkedAt).slice(0, 10))}</time>
      <span><i class="dot${c.alert ? ' alert' : ''}"></i>${esc(s2.name)}</span>
      <b>${esc(fmt(c.infraHa ?? c.changedHa, 1))} ha · ${esc(fmt(levelOf(c), 1))}%</b></a></li>`).join('');
    state.fleetShown = matched;
    drawFleetMarkers(k);
    if (!$('view-sites').hidden) showFleetMap(state.fitFleet);
    state.fitFleet = false;
  }
  // Fleet map: one marker per site, nearby sites grouped into a count that opens on tap.
  function drawFleetMarkers(k = fleetKpis(store.sites, Date.now(), dueDays())) {
    fleetLayer.clearLayers();
    const z = map.getZoom();
    if (z == null) return;
    const pts = (state.fleetShown || store.sites).map((s) => { const c = bboxCenter(s.bbox), p = map.project([c.lat, c.lon], z); return { x: p.x, y: p.y, s, c }; });
    for (const g of clusterPoints(pts, 52)) {
      const st = worstStatus(g.items.map((i) => k.statuses[i.s.id]));
      if (g.items.length === 1) {
        const { s, c } = g.items[0];
        L.circleMarker([c.lat, c.lon], { radius: 9, color: '#fff', weight: 2.5, fillColor: STATUS_COLOR[st], fillOpacity: 1 })
          .bindTooltip(esc(s.name), { direction: 'top', offset: [0, -8] })
          .on('click', () => {
            const li = document.querySelector(`.site[data-id="${CSS.escape(s.id)}"]`);
            if (!li) { location.hash = `#site?id=${encodeURIComponent(s.id)}`; return; }
            li.scrollIntoView({ behavior: 'smooth', block: 'center' }); li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 1400);
          })
          .addTo(fleetLayer);
      } else {
        const lat = g.items.reduce((v, i) => v + i.c.lat, 0) / g.items.length, lon = g.items.reduce((v, i) => v + i.c.lon, 0) / g.items.length;
        const d = 34 + Math.min(18, Math.log2(g.items.length) * 4);
        L.marker([lat, lon], { title: t('clusterLabel', { n: g.items.length }), alt: t('clusterLabel', { n: g.items.length }), icon: L.divIcon({ className: `cluster st-${st}`, html: `<b>${g.items.length}</b>`, iconSize: [d, d] }) })
          .on('click', () => map.fitBounds(g.items.map((i) => [i.c.lat, i.c.lon]), { padding: [60, 60], maxZoom: 14 }))
          .addTo(fleetLayer);
      }
    }
  }
  map.on('zoomend', () => { if (map.hasLayer(fleetLayer)) drawFleetMarkers(); });
  // Map markers follow the list filters; changing the status or type filter zooms to the sites shown.
  function showFleetMap(fit = false) {
    if (!map.hasLayer(fleetLayer)) fleetLayer.addTo(map);
    const pts = (state.fleetShown || store.sites).map((s) => { const c = bboxCenter(s.bbox); return [c.lat, c.lon]; });
    if (!fit || !pts.length) return;
    map.invalidateSize({ pan: false }); // the map may have just changed height or been hidden
    map.fitBounds(pts, { padding: [40, 40], maxZoom: 11 });
  }
  function openHtml(html, name) {
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) download(name, blob);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  $('fleetReport').addEventListener('click', () => {
    if (!store.sites.length) { toast(t('shareEmpty')); return; }
    const k = fleetKpis(store.sites, Date.now(), dueDays());
    openHtml(fleetReportHtml(fleetOrder(store.sites, k), k, t), `gridsight-fleet-${ymd(new Date())}.html`);
  });
  $('starterFleet').addEventListener('click', () => {
    for (const idx of [0, 3, 5]) {
      const p = PRESETS[idx];
      store.addSite({ name: presetName(p, lang), type: p.type, bbox: bboxFromCenter(p.lat, p.lon, p.side), threshold: 5, baselineDate: p.before });
    }
    renderSites();
    showFleetMap(true);
  });

  $('siteFilter').addEventListener('input', () => { state.listLimit = PAGE; renderSites(); });
  $('statusChips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-st]');
    if (!b) return;
    state.listLimit = PAGE;
    state.fleetStatus = b.dataset.st === state.fleetStatus ? 'all' : b.dataset.st;
    state.fitFleet = true;
    renderSites();
  });
  $('typeFilter').addEventListener('change', () => { state.fleetType = $('typeFilter').value; state.fitFleet = true; renderSites(); });
  document.addEventListener('click', (e) => { document.querySelectorAll('details.more[open]').forEach((d) => { if (!d.contains(e.target)) d.removeAttribute('open'); }); });
  $('siteSort').addEventListener('change', () => { state.listLimit = PAGE; renderSites(); });
  $('moreSites').addEventListener('click', () => {
    const at = state.listLimit; state.listLimit += PAGE; renderSites();
    $('sitesList').children[at]?.querySelector('h3 a')?.focus({ preventScroll: true });
  });
  $('sitesList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.closest('.site').dataset.id;
    btn.closest('details')?.removeAttribute('open');
    await siteAction(btn.dataset.act, id, btn);
  });
  async function siteAction(act, id, btn) {
    const site = store.getSite(id);
    if (!site) return;
    if (act === 'locate') {
      const c = bboxCenter(site.bbox);
      map.flyTo([c.lat, c.lon], 13, { duration: 0.8 });
      revealMap();
      return;
    }
    if (act === 'open') {
      if (site.polygon) setPolygon(site.polygon); else setBbox(site.bbox);
      const last = site.history[site.history.length - 1];
      $('dBefore').value = site.baselineDate || last?.before || $('dBefore').value;
      if (last?.after) $('dAfter').value = last.after;
      location.hash = '#analyze';
    } else if (act === 'report') {
      const imgs = state.activeSiteId === id && state.result ? { before: $('cBefore').toDataURL(), after: $('cAfter').toDataURL(), change: $('cChange').toDataURL() } : null;
      const last = lastCheck(site);
      openHtml(siteReportHtml(site, t, imgs || (last?.thumb ? { change: last.thumb } : null)), `${safeFileName(site.name)}-report.html`);
    } else if (act === 'ack') { store.acknowledge(id); renderSites(); if (document.body.dataset.view === 'site') renderDossier(); }
    else if (act === 'del') {
      const copy = JSON.parse(JSON.stringify(site));
      const index = store.sites.indexOf(site);
      store.removeSite(id); renderSites();
      if (document.body.dataset.view === 'site') location.hash = '#sites';
      toast(t('deleted', { name: site.name }), { label: t('undo'), run: () => {
        store.addSite(copy);
        const list = store.state.sites, j = list.findIndex((x) => x.id === copy.id);
        if (j >= 0 && index >= 0 && index < list.length) { const [it] = list.splice(j, 1); list.splice(index, 0, it); store.save(); }
        renderSites();
      } });
    } else if (act === 'edit') {
      state.editingId = id;
      $('siteDlgTitle').textContent = t('editTitle');
      $('fName').value = site.name; $('fType').value = site.type; $('fThr').value = String(site.threshold);
      $('fBase').value = site.baselineDate || ''; $('fNotes').value = site.notes || '';
      $('siteDlg').showModal();
    } else if (act === 'check') {
      if (busy()) return;
      if (btn) { btn.disabled = true; btn.textContent = t('running'); }
      await checkSite(site);
      renderSites();
      if (document.body.dataset.view === 'site') renderDossier();
      if (btn) { btn.disabled = false; btn.textContent = t('checkNow'); }
    }
  }

  async function checkSite(site) {
    $('sitesMsg').textContent = `${state.batchLabel || ''}${site.name} · ${t('running')}`;
    $('dsMsg').textContent = $('sitesMsg').textContent;
    try {
      const today = ymd(new Date());
      const baseline = baselineFor(site, today);
      if (!site.baselineDate) { store.updateSite(site.id, { baselineDate: baseline }); site = store.getSite(site.id); }
      const r = await runAnalysis({ bbox: site.bbox, polygon: site.polygon, beforeDate: baseline, afterDate: today, windowDays: 30, maxCloud: clampNum($('cloud').value, 0, 100, 30), mode: site.mode });
      state.result = r; state.activeSiteId = site.id;
      renderResult();
      store.addCheck(site.id, checkRecord(r, site));
      $('sitesMsg').textContent = ''; $('dsMsg').textContent = '';
      return true;
    } catch (e) {
      $('sitesMsg').textContent = $('dsMsg').textContent = e instanceof CancelledError ? '' : `${site.name}: ${friendlyError(e)}`;
      return false;
    } finally { $('progress').hidden = true; }
  }
  // Check many sites in a row, with progress, a Stop button, and an early stop when checks keep failing.
  const AUTO_LIMIT = 10;
  async function checkBatch({ auto = false } = {}) {
    if (state.batch) return null;
    if (state.abort) { if (!auto) toast(t('busyRunning')); return null; }
    const all = checkQueue(store.sites, { days: dueDays() });
    const list = auto ? all.slice(0, AUTO_LIMIT) : all;
    if (!list.length) { if (!auto) $('sitesMsg').textContent = '✓'; return null; }
    state.batch = new AbortController();
    const btn = $('checkAllBtn');
    btn.textContent = t('stopChecks'); btn.classList.remove('primary');
    if (auto) toast(t('autoChecking', { n: list.length }));
    let r;
    try {
      r = await runChecks(list, async (site) => {
        const ok = await checkSite(site);
        renderSites();
        return { ok, alert: !!store.getSite(site.id)?.alert };
      }, {
        signal: state.batch.signal,
        onProgress: (i, n) => { state.batchLabel = n > 1 ? `${i + 1} / ${n} · ` : ''; },
      });
    } finally {
      state.batch = null; state.batchLabel = '';
      btn.textContent = t('checkAll'); btn.classList.add('primary');
      renderSites();
    }
    const stillDue = checkQueue(store.sites, { days: dueDays() }).length;
    let msg = t('batchDone', { n: r.done + r.failed, a: r.alerts, f: r.failed });
    if (r.stopped === 'failures') msg = t('batchFailStop', { n: r.failed }) + ' ' + msg;
    else if (r.stopped === 'user') msg = t('batchStopped', { n: stillDue }) + ' ' + msg;
    else if (auto && all.length > list.length) msg += ' ' + t('autoMore', { n: all.length - list.length });
    $('sitesMsg').textContent = msg;
    if (auto || r.stopped) toast(msg);
    return r;
  }
  $('checkAllBtn').addEventListener('click', () => {
    if (bd.run) { busy(); return; }
    if (state.batch) { state.batch.abort(); state.abort?.abort(); return; }
    checkBatch().catch(() => {});
  });
  $('shareSites').addEventListener('click', async () => {
    if (!store.sites.length) { toast(t('shareEmpty')); return; }
    const url = `${location.origin}${location.pathname}#sites?share=${encodeShare(store.sites)}`;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'GridSight', url });
      else { await navigator.clipboard.writeText(url); toast(t('shareCopied')); }
    } catch (err) { if (err?.name !== 'AbortError') toast(url); }
  });
  function checkShareHash() {
    const m = location.hash.match(/^#sites\?share=([A-Za-z0-9_-]+)/);
    if (!m) return;
    const sites = decodeShare(m[1]);
    history.replaceState(null, '', '#sites');
    if (!sites.length) { toast(t('errors.generic', { msg: 'invalid link' })); return; }
    $('shareList').innerHTML = sites.map((s) => `<li>${esc(s.name)} · ${esc(t('types.' + s.type))}</li>`).join('');
    $('shareDlg').showModal();
    $('shareDlg').addEventListener('close', () => {
      if ($('shareDlg').returnValue !== 'yes') return;
      const { added, duplicates } = store.addSites(sites);
      renderSites();
      $('sitesMsg').textContent = t('imported', { n: added }) + (duplicates ? ' · ' + t('importDupes', { n: duplicates }) : '');
    }, { once: true });
  }
  const closeExportMenu = () => { $('exportMenu').open = false; };
  $('exportSites').addEventListener('click', () => { closeExportMenu(); download(`gridsight-sites-${ymd(new Date())}.json`, store.exportJson(), 'application/json'); });
  function exportFleet(kind) {
    closeExportMenu();
    if (!store.sites.length) { toast(t('exportEmpty')); return; }
    const kpis = fleetKpis(store.sites, Date.now(), dueDays());
    const sites = fleetOrder(store.sites, kpis);
    const day = ymd(new Date());
    if (kind === 'csv') download(`gridsight-fleet-${day}.csv`, '\ufeff' + toCsv(fleetRows(sites, kpis)), 'text/csv;charset=utf-8');
    else download(`gridsight-fleet-${day}.geojson`, JSON.stringify(fleetGeoJson(sites, kpis)), 'application/geo+json');
  }
  $('exportFleetCsv').addEventListener('click', () => exportFleet('csv'));
  $('exportFleetGeo').addEventListener('click', () => exportFleet('geojson'));
  $('importFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const r = parseSitesFile(await f.text(), f.name);
      let n = 0, dupes = 0;
      if (r.kind === 'backup') n = store.importJson(r.text);
      else ({ added: n, duplicates: dupes } = store.addSites(r.sites.map((s) => ({ ...s, baselineDate: /^\d{4}-\d{2}-\d{2}$/.test(s.baselineDate || '') ? s.baselineDate : defaultBaseline(ymd(new Date())) }))));
      state.fleetStatus = 'all'; state.fleetType = ''; $('siteFilter').value = ''; state.listLimit = PAGE; state.fitFleet = n > 0;
      renderSites();
      const msg = t('imported', { n }) + (dupes ? ' · ' + t('importDupes', { n: dupes }) : '') + (r.skipped ? ' · ' + t('importSkipped', { n: r.skipped }) : '');
      $('sitesMsg').textContent = msg; toast(msg);
    }
    catch (err) { $('sitesMsg').textContent = t('errors.generic', { msg: err.message }); }
    e.target.value = '';
  });

  // ---------- trends ----------
  $('seriesBtn').addEventListener('click', async () => {
    if (!state.bbox) { toast(t('areaHelp')); return; }
    const from = $('sFrom').value, to = $('sTo').value;
    if (!from || !to || to < from) { toast(t('errors.dates')); return; }
    $('seriesError').hidden = true; $('seriesBtn').disabled = true; $('seriesCancel').hidden = false;
    state.sAbort = new AbortController();
    stopTimelapse(); state.seriesBbox = state.bbox.slice();
    const pts = [];
    try {
      await ensureGeoTIFF();
      state.series = await pipeline.series({
        bbox: state.bbox, from: `${from}-01`, to: `${to}-01`, maxCloud: clampNum($('sCloud').value, 0, 100, 40),
        maxPoints: clampNum($('sPts').value, 3, 24, 12), signal: state.sAbort.signal, frames: true, mode: $('sSource').value,
        onPoint: (p, i, n) => { pts.push(p); state.series = pts.slice(); renderSeries(); progress('s', `${p.month} (${i + 1}/${n})`, (i + 1) / n); },
      });
      renderSeries();
    } catch (e) {
      if (!(e instanceof CancelledError)) { $('seriesError').textContent = friendlyError(e); $('seriesError').hidden = false; }
    } finally {
      $('seriesBtn').disabled = false; $('seriesCancel').hidden = true; $('sProgress').hidden = true; state.sAbort = null;
    }
  });
  $('seriesCancel').addEventListener('click', () => state.sAbort?.abort());
  $('seriesCsv').addEventListener('click', () => state.series && download(`gridsight-trend-${ymd(new Date())}.csv`, '﻿' + toCsv(seriesRows(null, state.series)), 'text/csv'));

  // ---------- time-lapse ----------
  let tlTimer = null, tlLayer = null;
  const frames = () => (state.series || []).filter((p) => p.frame);
  function frameUrl(p) {
    if (!p.frameUrl) p.frameUrl = drawRgba(document.createElement('canvas'), p.frame.rgba, p.frame.width, p.frame.height).toDataURL();
    return p.frameUrl;
  }
  function showFrame(i) {
    const fr = frames();
    const p = fr[i];
    if (!p || !state.seriesBbox) return;
    const b = state.seriesBbox, bounds = [[b[1], b[0]], [b[3], b[2]]];
    if (!tlLayer) tlLayer = L.imageOverlay(frameUrl(p), bounds, { opacity: 1 }).addTo(map);
    else { tlLayer.setUrl(frameUrl(p)); tlLayer.setBounds(L.latLngBounds(bounds)); if (!map.hasLayer(tlLayer)) tlLayer.addTo(map); }
    $('tlFrame').value = String(i);
    $('tlLabel').textContent = p.date || p.month;
    $('mapStat').hidden = false;
    $('mapStat').innerHTML = `<b>${esc(p.date || p.month)}</b>${esc(t('tlTitle'))} · ${p.mode === 'radar' ? `VV ${esc(fmt(p.vvDb, 1))} dB` : `${esc(t('green'))} ${esc(fmt(p.ndvi, 2))}`}`;
  }
  function stopTimelapse() {
    clearInterval(tlTimer); tlTimer = null;
    $('tlPlay').textContent = t('tlPlay');
  }
  function renderTimelapse() {
    const fr = frames();
    $('tlCard').hidden = fr.length < 2;
    $('tlFrame').max = String(Math.max(0, fr.length - 1));
  }
  $('tlPlay').addEventListener('click', () => {
    if (tlTimer) { stopTimelapse(); return; }
    const n = frames().length;
    if (n < 2) return;
    map.fitBounds([[state.seriesBbox[1], state.seriesBbox[0]], [state.seriesBbox[3], state.seriesBbox[2]]], { padding: [30, 30] });
    let i = Number($('tlFrame').value) || 0;
    showFrame(i);
    tlTimer = setInterval(() => { i = (i + 1) % frames().length; showFrame(i); }, 800);
    $('tlPlay').textContent = t('tlPause');
  });
  $('tlFrame').addEventListener('input', () => { stopTimelapse(); showFrame(Number($('tlFrame').value)); });
  $('tlVideo').addEventListener('click', async () => {
    const fr = frames();
    const mime = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m));
    if (!mime || fr.length < 2) { toast(t('tlNoVideo')); return; }
    stopTimelapse();
    const W = 720, H = Math.round((720 * fr[0].frame.height) / fr[0].frame.width) + 60;
    const cv = Object.assign(document.createElement('canvas'), { width: W, height: H });
    const g = cv.getContext('2d');
    const imgs = await Promise.all(fr.map((p) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = frameUrl(p); })));
    const draw = (k) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
      g.imageSmoothingEnabled = false; g.drawImage(imgs[k], 0, 0, W, H - 60);
      g.fillStyle = '#1f3cff'; g.fillRect(0, H - 60, W, 60);
      g.fillStyle = '#ffffff'; g.font = '700 26px "IBM Plex Mono", monospace';
      g.fillText(fr[k].date || fr[k].month, 20, H - 20);
      g.font = '800 22px "Schibsted Grotesk", sans-serif'; g.textAlign = 'right'; g.fillText('GridSight', W - 20, H - 22); g.textAlign = 'left';
    };
    draw(0);
    const rec = new MediaRecorder(cv.captureStream(30), { mimeType: mime });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((res) => { rec.onstop = res; });
    $('tlVideo').disabled = true; $('tlVideo').textContent = t('tlRecording');
    rec.start();
    for (let k = 0; k < imgs.length; k++) { draw(k); await new Promise((r) => setTimeout(r, 800)); }
    rec.stop(); await done;
    $('tlVideo').disabled = false; $('tlVideo').textContent = t('tlVideo');
    download(`gridsight-timelapse-${ymd(new Date())}.${mime.includes('mp4') ? 'mp4' : 'webm'}`, new Blob(chunks, { type: mime.split(';')[0] }));
  });
  window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#trends')) { stopTimelapse(); if (tlLayer) map.removeLayer(tlLayer); } });

  function renderSeries() {
    renderTimelapse();
    const sr = state.series || [];
    $('seriesEmpty').hidden = sr.length > 0;
    $('seriesCsv').disabled = !sr.length;
    const isRadar = sr.some((p) => p.mode === 'radar');
    const cols = isRadar ? [['VV dB', 'vvDb', 1], ['VH dB', 'vhDb', 1]] : [[t('green'), 'ndvi', 3], [t('bare'), 'ndbi', 3]];
    $('seriesTable').innerHTML = sr.length ? `<thead><tr><th>Month</th><th>${esc(t('scene'))}</th><th>${esc(t('validPx'))}</th>${cols.map((c) => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>` +
      sr.map((p) => `<tr><td>${esc(p.month)}</td><td>${esc(p.date || t('noScene'))}</td><td>${p.validPct ? fmt(p.validPct, 0) + '%' : '—'}</td>${cols.map((c) => `<td>${fmt(p[c[1]], c[2])}</td>`).join('')}</tr>`).join('') + '</tbody>' : '';
    const labels = sr.map((p) => p.month);
    const data = { labels, datasets: cols.map((c, k) => ({ label: c[0], data: sr.map((p) => p[c[1]]), borderColor: k ? '#ff5a1f' : '#1f3cff', backgroundColor: k ? '#ff5a1f' : '#1f3cff', spanGaps: true, tension: 0.2 })) };
    const scales = isRadar ? { y: { suggestedMin: -25, suggestedMax: 0 } } : { y: { suggestedMin: -0.3, suggestedMax: 0.8 } };
    if (state.chart) { state.chart.data = data; state.chart.options.scales = scales; state.chart.update(); return; }
    if (!window.Chart) {
      if (!sr.length || renderSeries.loading) return;
      renderSeries.loading = true;
      loadScript('vendor/chart.umd.js').then(() => { renderSeries.loading = false; renderSeries(); }, () => { renderSeries.loading = false; });
      return;
    }
    state.chart = new Chart($('seriesChart'), {
      type: 'line', data,
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { position: 'bottom' } }, scales },
    });
  }

  // ---------- views, language ----------
  // ---------- site dossier ----------
  const dossierLayer = L.layerGroup();
  function dossierId() { return new URLSearchParams(location.hash.split('?')[1] || '').get('id'); }
  function renderDossier() {
    const site = store.getSite(dossierId());
    if (!site) { location.hash = '#sites'; return; }
    const k = fleetKpis(store.sites, Date.now(), dueDays());
    const st = k.statuses[site.id];
    const last = lastCheck(site);
    const size = bboxSizeKm(site.bbox);
    const stLabel = { alert: 'stAlert', due: 'stDue', new: 'stNew', ok: 'stOk' };
    $('dsName').innerHTML = `${esc(site.name)} <span class="chip st-${st}">${esc(t(stLabel[st]))}</span>`;
    $('dsMeta').innerHTML = [t('types.' + site.type), site.lastCheckedAt ? t('updatedOn', { d: niceDate(site.lastCheckedAt.slice(0, 10)) }) : '', site.notes || '']
      .filter(Boolean).map((x, i) => (i < 2 ? `<span class="nw">${esc(x)}</span>` : esc(x))).join(' · ');
    $('dsSay').textContent = sayBuilt(site);
    $('dsThumb').hidden = !last?.thumb;
    $('dsKpis').innerHTML = [
      kpiTile(t(last && levelName(last) !== 'builtShare' ? levelName(last) : 'shareOfArea'), last ? `${esc(fmt(levelOf(last), 1))}<i> %</i>` : '—', '', site.alert ? 'kpi-hot' : ''),
      kpiTile(t('kpiInfra'), last ? `${esc(fmt(last.infraHa ?? last.changedHa, (last.infraHa ?? last.changedHa) < 10 ? 1 : 0))}<i> ${esc(t('haWord'))}</i>` : '—'),
      ...(site.type === 'solar' && last?.newPvHa ? [kpiTile(t('kpiMw'), `≈ ${esc(fmt(capacityMw(last.newPvHa).mid, 0))}<i> MW</i>`)] : []),
      kpiTile(t('threshold2'), `${esc(fmt(site.threshold, 1))}<i> %</i>`, site.ackPct != null ? t('nextAlertAt', { pct: fmt(nextAlertPct(site.threshold, site.ackPct), 1) }) : ''),
      kpiTile(t('sideKm'), `${esc(fmt(size.w, 1))} × ${esc(fmt(size.h, 1))}<i> km</i>`, `${t('baseline')} ${site.baselineDate ? niceDate(site.baselineDate) : '—'}`),
    ].join('');
    $('dsChart').innerHTML = site.history.length === 1 ? '' : site.history.length ? historySvg(site.history, site.threshold, Math.max(300, Math.round($('dsChart').clientWidth) || 720), 220, niceDate) : `<p class="muted">${esc(t('dsNoHistory'))}</p>`;
    $('dsThumb').innerHTML = last?.thumb ? `<img src="${esc(last.thumb)}" alt="">` : `<p class="muted">${esc(t('dsNoHistory'))}</p>`;
    const rows = [...site.history].reverse();
    $('dsTable').innerHTML = rows.length ? `<thead><tr><th>${esc(t('lastCheck'))}</th><th>${esc(t('before'))}</th><th>${esc(t('after'))}</th><th>${esc(t('shareOfArea'))}</th><th>${esc(t('kpiInfra'))}</th><th>${esc(t('validPx'))}</th><th>${esc(t('stAlert'))}</th></tr></thead><tbody>` +
      rows.map((h) => `<tr><td>${esc(niceDate(String(h.checkedAt || '').slice(0, 10)))}</td><td>${esc(niceDate(h.before))}</td><td>${esc(niceDate(h.after))}</td><td>${esc(fmt(levelOf(h), 1))}%</td><td>${esc(shortHa(h.infraHa ?? h.changedHa))}</td><td>${esc(fmt(h.validPct, 0))}%</td><td>${h.alert ? '●' : ''}</td></tr>`).join('') + '</tbody>' : '';
    dossierLayer.clearLayers();
    const shape = site.polygon ? L.polygon(site.polygon.map(([lon, lat]) => [lat, lon])) : L.rectangle([[site.bbox[1], site.bbox[0]], [site.bbox[3], site.bbox[2]]]);
    shape.setStyle({ color: st === 'alert' ? '#ff5a1f' : '#1f3cff', weight: 3, fillOpacity: 0.08 }).addTo(dossierLayer);
    if (!map.hasLayer(dossierLayer)) dossierLayer.addTo(map);
    if (renderDossier.fitted !== site.id + site.bbox) { map.invalidateSize({ pan: false }); map.fitBounds(shape.getBounds(), { padding: [40, 40], maxZoom: 15 }); }
    renderDossier.fitted = site.id + site.bbox;
    bd.layer = null;
    renderBuild(site);
  }
  $('dsActions').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-dact]');
    if (b) siteAction(b.dataset.dact, dossierId(), b);
  });

  // ---------- construction timeline ----------
  const bd = { id: null, map: null, frames: null, k: 0, timer: null, run: null, layer: null };
  const canvasFrom = (rgba, w, h) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); c.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0); return c; };
  function renderBuild(site) {
    if (bd.id !== site.id) { stopBuildPlay(); Object.assign(bd, { id: site.id, map: null, frames: null, k: 0, made: null }); $('bdError').hidden = true; }
    const b = site.build, running = bd.run?.id === site.id;
    if (!running) $('bProgress').hidden = true;
    $('bdRun').textContent = t(running ? 'cancel' : b ? 'bdRebuild' : 'bdBuild');
    $('bdRun').classList.toggle('primary', !b && !running);
    $('bdText').textContent = b ? buildText(b, t, fmt, site.type === 'solar', /zh|ja/.test(lang) ? '' : ' ', niceDate) : t('bdHelp');
    $('bdText').classList.toggle('muted', !b);
    const one = site.history.at(-1)?.infraHa, many = b?.ha.at(-1);
    $('bdWhy').hidden = !(b && one > 1 && Math.abs(one - many) > 0.15 * Math.max(one, many));
    $('bdBody').hidden = !b;
    if (!b) return;
    if (bd.made !== b) {
      bd.made = b; bd.k = b.dates.length; bd.frames = null; $('bdVideo').hidden = true; dropClip();
      bd.map = b.map ? unpackMap(b.map, b.w * b.h) : null;
      getFrames(site.id).then(async (f) => {
        if (bd.made !== b || !f || f.dates?.join() !== b.dates.join()) return;
        const imgs = await Promise.all(f.urls.map((u) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = u; })));
        if (bd.made === b) { bd.frames = imgs; bd.clear = f.clear || []; $('bdVideo').hidden = !clipType(); drawBuild(); }
      });
    }
    $('bdRange').max = String(b.dates.length);
    drawBuild();
  }
  function drawBuild() {
    const site = store.getSite(bd.id), b = site?.build;
    if (!b || document.body.dataset.view !== 'site') return;
    const k = bd.k, n = b.dates.length, c = $('bdCanvas'), g = c.getContext('2d'), img = bd.frames?.[k - 1];
    c.width = img?.width || b.w || 320; c.height = img?.height || b.h || 320;
    c.style.background = 'var(--soft)';
    g.imageSmoothingEnabled = false;
    if (img) g.drawImage(img, 0, 0);
    const tint = bd.map ? canvasFrom(onsetRgba(bd.map, n, k, img ? 150 : 255), b.w, b.h) : null;
    if (tint && $('bdTint').checked) g.drawImage(tint, 0, 0, c.width, c.height);
    if (bd.layer) { dossierLayer.removeLayer(bd.layer); bd.layer = null; }
    if (tint && $('bdTint').checked) bd.layer = L.imageOverlay(tint.toDataURL(), [[site.bbox[1], site.bbox[0]], [site.bbox[3], site.bbox[2]]], { opacity: 0.8, className: 'pixelated' }).addTo(dossierLayer);
    const ha = b.ha[k - 1], wait = k === n && b.pendingHa >= 0.5 ? b.pendingHa : 0; // the newest photo alone proves nothing yet
    $('bdRange').value = String(k);
    $('bdRange').setAttribute('aria-valuetext', b.dates[k - 1]);
    $('bdDate').textContent = niceDate(b.dates[k - 1]);
    $('bdHa').textContent = t('bdBuilt', { ha: fmt(ha, ha < 10 ? 1 : 0) }) + (wait ? ` · ${t('bdWait', { ha: shortHa(wait) })}` : '');
    $('bdChart').innerHTML = buildSvg(b, { W: Math.max(300, Math.round($('bdChart').clientWidth) || 560), H: 210, cursor: k, label: esc(t('bdTitle')), day: monthOf });
  }
  // ---------- the history as a short video ----------
  const clip = { ctrl: null, url: null, file: null };
  function dropClip() {
    clip.ctrl?.abort(); if (clip.url) URL.revokeObjectURL(clip.url);
    Object.assign(clip, { ctrl: null, url: null, file: null });
    $('bdClip').hidden = true; $('bdClipV').removeAttribute('src'); $('bdVideo').textContent = t('bdVideo');
  }
  /** Draws the story at a given second: the satellite picture, what stands so far, the date and a progress line. */
  function clipPainter(site, b, frames) {
    const W = 1080, H = 1350, P = 56, S = W - P * 2, n = b.dates.length, c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d');
    const head = (px, w = 800) => { g.font = `${w} ${px}px "Schibsted Grotesk", system-ui, sans-serif`; }, text = (px, w = 400) => { g.font = `${w} ${px}px "IBM Plex Sans", system-ui, sans-serif`; };
    // Cloudy pictures are left out of the film (their figures still count), unless that would leave too few.
    let use = frames.map((_, i) => i).filter((i) => frames[i] && (bd.clear?.[i] ?? 100) >= 80);
    if (use.length < 4) use = frames.map((_, i) => i).filter((i) => frames[i]);
    const N = use.length, ha = use.map((i) => b.ha[i]);
    const steps = use.map((i) => { const img = frames[i]; // everything heavy is prepared once
      const f = Object.assign(document.createElement('canvas'), { width: S, height: S }), q = f.getContext('2d'), k = Math.min(img.width, img.height);
      q.imageSmoothingQuality = 'high'; q.drawImage(img, (img.width - k) / 2, (img.height - k) / 2, k, k, 0, 0, S, S);
      return f;
    });
    // What was finished since the picture before glows once, then the photograph speaks for itself. The newest
    // photo's additions are not confirmed yet, so they do not glow.
    const glow = use.map((i, u) => {
      const from = u ? use[u - 1] + 2 : 1, to = Math.min(i + 1, n - 1); // finished since the picture shown before
      const px = new Uint8ClampedArray(b.w * b.h * 4), m = Math.min(b.w, b.h); let any = false;
      for (let j = 0; j < bd.map.length; j++) if (bd.map[j] >= from && bd.map[j] <= to) { px.set([255, 122, 60, 215], j * 4); any = true; }
      if (!any) return null;
      const f = Object.assign(document.createElement('canvas'), { width: S, height: S }), q = f.getContext('2d');
      q.drawImage(canvasFrom(px, b.w, b.h), (b.w - m) / 2, (b.h - m) / 2, m, m, 0, 0, S, S);
      return f;
    });
    const max = Math.max(1, b.ha[n - 1]);
    const draw = (s) => {
      const m = clipMoment(s, N), from = m.k ? ha[m.k - 1] : 0, now = from + (ha[m.k] - from) * m.fade;
      g.globalAlpha = 1; g.fillStyle = '#070a16'; g.fillRect(0, 0, W, H);
      g.fillStyle = '#93a4ff'; head(30); g.textAlign = 'right'; g.fillText('GridSight', W - P, 80); g.textAlign = 'left';
      g.fillStyle = '#f1f3ff'; let px = 46; head(px); while (g.measureText(site.name).width > S - 210 && px > 24) head(--px); g.fillText(site.name, P, 84, S - 200);
      g.save(); g.beginPath(); if (g.roundRect) g.roundRect(P, 122, S, S, 36); else g.rect(P, 122, S, S); g.clip();
      if (m.k) g.drawImage(steps[m.k - 1], P, 122);
      g.globalAlpha = m.fade; g.drawImage(steps[m.k], P, 122);
      if (glow[m.k]) { g.globalAlpha = m.fade * (1 - m.past); g.drawImage(glow[m.k], P, 122); }
      g.restore();
      const y = 122 + S;
      g.fillStyle = '#f1f3ff'; head(54); g.fillText(monthOf(b.dates[use[m.k]]), P, y + 80);
      g.fillStyle = '#ff8a5c'; head(54); g.textAlign = 'right'; g.fillText(t('bdBuilt', { ha: fmt(now, max < 10 ? 1 : 0) }), W - P, y + 80); g.textAlign = 'left';
      g.fillStyle = '#1e2542'; g.fillRect(P, y + 112, S, 10); g.fillStyle = '#ff8a5c'; g.fillRect(P, y + 112, S * m.at, 10);
      g.fillStyle = '#8f98bd'; text(22); g.fillText(t('footer'), P, y + 166, S);
      return m.done;
    };
    return { canvas: c, draw, total: clipMoment(0, N).total };
  }
  $('bdVideo').addEventListener('click', async () => {
    if (clip.ctrl) { clip.ctrl.abort(); return; }
    const site = store.getSite(bd.id), b = site?.build, type = clipType();
    if (!b || !bd.frames || !type) return;
    dropClip(); stopBuildPlay();
    const ctrl = clip.ctrl = new AbortController();
    try {
      const p = clipPainter(site, b, bd.frames);
      const blob = await recordClip(p.canvas, p.draw, { type, signal: ctrl.signal, onProgress: (s) => { $('bdVideo').textContent = t('clipMaking', { p: Math.min(99, Math.round((s / p.total) * 100)) }); } });
      if (clip.ctrl !== ctrl) return;
      clip.file = new File([blob], `${safeFileName(site.name || 'gridsight')}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, { type: blob.type });
      clip.url = URL.createObjectURL(blob); $('bdClipV').src = clip.url; $('bdClip').hidden = false;
      $('bdClipShare').hidden = !navigator.canShare?.({ files: [clip.file] });
      $('bdClipV').play().catch(() => {}); $('bdClip').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (e) { if (e?.name !== 'AbortError') toast(t('clipFail')); } finally { if (clip.ctrl === ctrl) { clip.ctrl = null; $('bdVideo').textContent = t('bdVideo'); } }
  });
  $('bdClipShare').addEventListener('click', () => navigator.share({ files: [clip.file], title: clip.file.name }).catch(() => {}));
  $('bdClipSave').addEventListener('click', () => { const a = Object.assign(document.createElement('a'), { href: clip.url, download: clip.file.name }); document.body.append(a); a.click(); a.remove(); });
  function stopBuildPlay() { clearInterval(bd.timer); bd.timer = null; $('bdPlay').textContent = t('bdPlay'); }
  $('bdPlay').addEventListener('click', () => {
    if (bd.timer) { stopBuildPlay(); return; }
    const n = store.getSite(bd.id)?.build?.dates.length;
    if (!n) return;
    if (bd.k >= n) bd.k = 0;
    const step = () => { bd.k++; drawBuild(); if (bd.k >= n) stopBuildPlay(); };
    bd.timer = setInterval(step, 900); $('bdPlay').textContent = t('bdPause'); step();
  });
  $('bdRange').addEventListener('input', () => { stopBuildPlay(); bd.k = Number($('bdRange').value); drawBuild(); });
  $('bdTint').addEventListener('change', drawBuild);
  $('bdChart').addEventListener('click', (e) => { const p = e.target.closest('.bpt'); if (p) { stopBuildPlay(); bd.k = Number(p.dataset.k); drawBuild(); } });
  window.addEventListener('resize', () => { if (document.body.dataset.view === 'site' && !$('bdBody').hidden) drawBuild(); });
  $('bdRun').addEventListener('click', () => {
    const site = store.getSite(dossierId());
    if (!site) return;
    if (bd.run) { if (bd.run.id === site.id) { bd.run.ctrl.abort(); } else toast(t('busyRunning')); return; }
    if (busy()) return;
    makeBuild(site).catch((e) => {
      if (e instanceof CancelledError) return;
      $('bdError').textContent = friendlyError(e); $('bdError').hidden = false; });
  });
  async function makeBuild(site) {
    const today = ymd(new Date()), baseline = baselineFor(site, today), dates = timelineDates(baseline, today);
    $('bdError').hidden = true;
    const fail = (msg) => { if (dossierId() === site.id) { $('bdError').textContent = msg; $('bdError').hidden = false; } };
    if (!dates.length) { fail(t('bdRecent')); return; }
    if (navigator.onLine === false) { fail(t('offline')); return; }
    const ctrl = new AbortController();
    startScan(site.bbox);
    bd.run = { id: site.id, ctrl }; state.batch = ctrl; // counts as the one running analysis
    renderBuild(site);
    const got = []; let base = null, lastErr = null;
    try {
      await ensureGeoTIFF();
      const gap = (Date.parse(dates[1]) - Date.parse(dates[0])) / 864e5;
      const all = [baseline, ...dates], win = Math.max(15, Math.min(30, Math.floor(gap / 2)));
      const show = (i, d, f = 0) => { if (dossierId() === site.id) progress('b', t('bdStep', { i: i + 1, n: all.length, d }), 0.9 * (i + f) / all.length); };
      const read = async (d, windowDays, onBand) => {
        const last = d === dates.at(-1); // the story ends on this one, so look further back for a clear day
        const x = await pipeline.sceneNear({ bbox: site.bbox, date: d, windowDays: last ? Math.max(windowDays, Math.min(75, Math.floor(gap * 0.8))) : windowDays, look: last ? 10 : 5, like: base, signal: ctrl.signal, onBand });
        if (!x || got.some((g) => g.date === x.date)) return x;
        const small = downsampleRgba(trueColor(x.bands, x.grid.width, x.grid.height), x.grid.width, x.grid.height, 480);
        const { green, red, nir, swir } = x.bands;
        got.push({ date: x.date, clear: Math.round(x.clear), green, red, nir, swir, valid: x.valid, url: canvasFrom(small.rgba, small.width, small.height).toDataURL('image/jpeg', 0.8) });
        base ||= { ...x, bands: null, valid: null };
        return x;
      };
      // The first photo fixes the map grid; the rest load three at a time.
      let now = null;
      const next = readAhead(all, (d) => { let bands = 0; return read(d, d === baseline ? 45 : win, () => { bands++; if (d === now) show(all.indexOf(d), d, Math.min(0.95, bands / 6)); }); }, () => (base ? 3 : 1));
      const r = await runChecks(all, async (d) => {
        const i = all.indexOf(d); let x;
        now = d;
        try { x = await next(i); } catch (e) { lastErr = e; if (!i) ctrl.abort(e); return { ok: false }; }
        if (!x && !i) { lastErr = Object.assign(new Error('noBefore'), { code: 'noBefore' }); ctrl.abort(); }
        return { ok: true }; // a cloudy date is skipped
      }, { signal: ctrl.signal, onProgress: (i, n, d) => show(i, d) });
      if (lastErr && (!got.length || r.stopped === 'failures')) throw lastErr;
      if (r.stopped) return;
      if (got.length < 5) { fail(t('bdFail', { n: got.length })); return; }
      const { width: w, height: h, projBbox: q } = base.grid, pixelHa = ((q[2] - q[0]) / w) * ((q[3] - q[1]) / h) / 1e4;
      const mask = site.polygon ? polygonMask(site.polygon, site.bbox, w, h) : null;
      const area = mask ? mask.reduce((v, x) => v + x, 0) : w * h;
      let onset;
      const work = () => {
        got.sort((x, y) => (x.date < y.date ? -1 : 1));
        onset = detectBuilt(got, w, h);
        if (mask) for (let i = 0; i < onset.length; i++) if (!mask[i]) onset[i] = 0;
        const ds = got.slice(1).map((x) => x.date);
        return { baseline: got[0].date, dates: ds, ...buildCurve(onset, ds, pixelHa), areaHa: Math.round(area * pixelHa) };
      };
      let b = work();
      // Second pass: a few more scenes inside the interval where building began, for a closer start date.
      const extra = startDates(b), first = got[0].date;
      if (extra.length && dossierId() === site.id) progress('b', t('bdRefine', { i: 1, n: extra.length, d: extra[0] }), 0.92);
      await Promise.all(extra.map((d) => read(d, 20).catch(() => null))); // optional: the first pass already stands
      if (ctrl.signal.aborted) return;
      for (let i = got.length - 1; i > 0; i--) if (got[i].date <= first && got[i] !== got[0]) got.splice(i, 1);
      if (extra.length) b = work();
      const s = shrinkMap(onset, w, h, 320);
      await putFrames(site.id, { dates: b.dates, urls: got.slice(1).map((x) => x.url), clear: got.slice(1).map((x) => x.clear) });
      if (store.getSite(site.id)) store.updateSite(site.id, { build: { ...b, madeAt: today, w: s.width, h: s.height, map: packMap(s.map) } });
    } finally {
      stopScan();
      bd.run = null; state.batch = null; $('progress').hidden = true;
      if (dossierId() === site.id && document.body.dataset.view === 'site') renderDossier();
    }
  }

  // ---------- auto-check on open ----------
  $('dueDays').addEventListener('change', () => { store.setSetting('dueDays', Number($('dueDays').value)); renderSites(); });
  $('autoCheck').addEventListener('change', async () => {
    const on = $('autoCheck').checked;
    store.setSetting('autoCheck', on);
    if (on && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* optional */ } }
  });
  async function autoCheckDue() {
    if (!store.settings.autoCheck || navigator.onLine === false) return;
    const r = await checkBatch({ auto: true });
    if (r?.alerts && 'Notification' in window && Notification.permission === 'granted') {
      const note = { body: t('autoDone', { n: r.done, a: r.alerts }), icon: 'icons/icon-192.png', tag: 'gridsight-changes' };
      // Android browsers only accept notifications from the service worker.
      try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg) await reg.showNotification(t('notifyTitle'), note); else new Notification(t('notifyTitle'), note); } catch { /* not available */ }
    }
  }

  function route() {
    const view = (location.hash.slice(1).split('?')[0] || (store.sites.length ? 'sites' : 'analyze'));
    const v = ['analyze', 'sites', 'trends', 'site'].includes(view) ? view : 'analyze';
    for (const id of ['analyze', 'sites', 'trends', 'site']) $('view-' + id).hidden = id !== v;
    const tab = v === 'site' ? 'sites' : v;
    document.querySelectorAll('.tabs a[data-view]').forEach((a) => { if (a.dataset.view === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    document.body.dataset.view = v;
    if (v !== 'site') { map.removeLayer(dossierLayer); stopBuildPlay(); renderDossier.fitted = null; }
    if (v === 'site') {
      for (const k of Object.keys(overlays)) overlays[k] && map.removeLayer(overlays[k]);
      [aoi, aoiPoly, fleetLayer].forEach((l) => map.removeLayer(l));
      renderDossier();
    } else if (v === 'sites') {
      for (const k of Object.keys(overlays)) overlays[k] && map.removeLayer(overlays[k]);
      [aoi, aoiPoly].forEach((l) => map.removeLayer(l));
      renderSites(); showFleetMap(!route.fitted); route.fitted = true;
    } else {
      map.removeLayer(fleetLayer);
      if (state.bbox) aoi.addTo(map);
      if (state.polygon) aoiPoly.addTo(map);
      applyLayerToggles();
      if (v === 'analyze' && state.bbox) scheduleStrip();
    }
    setTimeout(() => map.invalidateSize(), 50);
  }
  // The first saved place makes a hidden map appear: fit it once it really has a size.
  let mapH = $('map').clientHeight;
  new ResizeObserver(() => {
    const h = $('map').clientHeight, shown = !mapH && h; mapH = h;
    if (!h) return;
    map.invalidateSize({ pan: false });
    if (shown && document.body.dataset.view === 'sites') showFleetMap(true);
  }).observe($('map'));
  // Every page opens at its top; going back to the list returns to where it was.
  history.scrollRestoration = 'manual';
  let lastHash = location.hash; const scrolls = {};
  window.addEventListener('scroll', () => { scrolls[lastHash.split('?')[0]] = window.scrollY; }, { passive: true });
  if (!state.bbox) { renderStories(); $('stories').hidden = false; }
  window.addEventListener('hashchange', () => {
    const back = lastHash.startsWith('#site?') && location.hash === '#sites' ? scrolls['#sites'] || 0 : 0;
    lastHash = location.hash; route(); window.scrollTo(0, back);
  });

  // ---------- phone bottom sheet ----------
  const sheet = { state: 'half', drag: null };
  const isPhone = () => matchMedia('(max-width: 600px)').matches;
  const rootStyle = document.documentElement.style;
  function setHeaderVar() { rootStyle.setProperty('--hdr', `${document.querySelector('.top').offsetHeight}px`); }
  function sheetHeights() {
    const H = window.innerHeight, hdr = document.querySelector('.top').offsetHeight;
    const nav = document.querySelector('.tabs').offsetHeight;
    const ask = document.querySelector('.ask').offsetHeight - ($('advFold').open ? $('advFold').offsetHeight - 48 : 0) + 42;
    return { peek: Math.round(H * 0.22), half: Math.round(Math.min(H * 0.62, Math.max(H * 0.46, ask))), full: H - hdr - nav - 8 };
  }
  function setSheet(stateName) {
    sheet.state = stateName;
    document.body.classList.toggle('sheet-full', stateName === 'full');
    rootStyle.setProperty('--sheet', `${sheetHeights()[stateName]}px`);
    $('sheetGrab').setAttribute('aria-expanded', String(stateName === 'full'));
    setTimeout(() => map.invalidateSize(), 300);
  }
  $('sheetGrab').addEventListener('pointerdown', (e) => {
    if (!isPhone()) return;
    sheet.drag = { y: e.clientY, h: $('panel').offsetHeight, moved: false };
    $('sheetGrab').setPointerCapture(e.pointerId);
    document.body.classList.add('sheet-drag');
  });
  $('sheetGrab').addEventListener('pointermove', (e) => {
    if (!sheet.drag) return;
    const dy = sheet.drag.y - e.clientY;
    if (Math.abs(dy) > 4) sheet.drag.moved = true;
    const hs = sheetHeights();
    rootStyle.setProperty('--sheet', `${Math.max(hs.peek * 0.7, Math.min(hs.full, sheet.drag.h + dy))}px`);
  });
  const endSheetDrag = () => {
    if (!sheet.drag) return;
    document.body.classList.remove('sheet-drag');
    const moved = sheet.drag.moved;
    sheet.drag = null;
    if (!moved) { setSheet(sheet.state === 'full' ? 'peek' : sheet.state === 'peek' ? 'half' : 'full'); return; }
    const h = $('panel').offsetHeight, hs = sheetHeights();
    setSheet(Object.entries(hs).sort((a, b) => Math.abs(a[1] - h) - Math.abs(b[1] - h))[0][0]);
  };
  $('sheetGrab').addEventListener('pointerup', endSheetDrag);
  $('sheetGrab').addEventListener('pointercancel', endSheetDrag);
  $('sheetGrab').addEventListener('keydown', (e) => {
    const order = ['peek', 'half', 'full'];
    if (e.key === 'ArrowUp') { e.preventDefault(); setSheet(order[Math.min(2, order.indexOf(sheet.state) + 1)]); }
    if (e.key === 'ArrowDown') { e.preventDefault(); setSheet(order[Math.max(0, order.indexOf(sheet.state) - 1)]); }
  });
  window.addEventListener('resize', () => { setHeaderVar(); if (isPhone()) setSheet(sheet.state); });
  setHeaderVar();
  setSheet('half');
  /** On phones in Inspect, reveal the map by lowering the sheet; elsewhere scroll the map into view. */
  function revealMap() { hideStories();
    if (isPhone() && !$('view-analyze').hidden) setSheet('peek');
    else document.querySelector('.mapwrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- guided tour ----------
  const TOUR = [
    { hash: '#analyze', el: () => $('searchForm') },
    { hash: '#analyze', el: () => $('runBtn') },
    { hash: '#sites', el: () => document.querySelector('.tabs a[data-view="sites"]') },
  ];
  let tourIdx = 0;
  function placeTour() {
    const step = TOUR[tourIdx];
    const el = step.el();
    if (!el) return;
    if (isPhone() && $('view-analyze').contains(el)) setSheet('half');
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    requestAnimationFrame(() => {
      const r = el.getBoundingClientRect(), pad = 6;
      Object.assign($('tourSpot').style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
      const card = $('tourCard'), cw = card.offsetWidth, ch = card.offsetHeight;
      const below = r.bottom + 14 + ch < innerHeight;
      card.style.top = `${Math.max(12, below ? r.bottom + 14 : r.top - ch - 14)}px`;
      card.style.left = `${Math.min(innerWidth - cw - 12, Math.max(12, r.left + r.width / 2 - cw / 2))}px`;
    });
    const [title, text] = t('tour')[tourIdx];
    $('tourStep').textContent = `${tourIdx + 1} / ${TOUR.length}`;
    $('tourTitle').textContent = title; $('tourText').textContent = text;
    $('tourBack').hidden = tourIdx === 0;
    $('tourNext').textContent = tourIdx === TOUR.length - 1 ? t('tourDone') : t('tourNext');
  }
  function showTourStep(i) {
    tourIdx = i;
    const h = TOUR[i].hash;
    if (h && !location.hash.startsWith(h)) { location.hash = h; setTimeout(placeTour, 120); } else placeTour();
  }
  function startTour() { $('tour').hidden = false; showTourStep(0); $('tourNext').focus(); }
  function endTour() { $('tour').hidden = true; store.setSetting('toured', true); if (isPhone() && !$('view-analyze').hidden) setSheet('half'); }
  $('tourNext').addEventListener('click', () => (tourIdx < TOUR.length - 1 ? showTourStep(tourIdx + 1) : endTour()));
  $('tourBack').addEventListener('click', () => showTourStep(Math.max(0, tourIdx - 1)));
  $('tourSkip').addEventListener('click', endTour);
  document.addEventListener('keydown', (e) => {
    if ($('tour').hidden) return;
    if (e.key === 'Escape') endTour();
    else if (e.key === 'ArrowRight') $('tourNext').click();
    else if (e.key === 'ArrowLeft' && tourIdx > 0) $('tourBack').click();
  });
  window.addEventListener('resize', () => { if (!$('tour').hidden) placeTour(); });

  // ---------- command palette ----------
  const cmd = { items: [], sel: 0 };
  function commands() {
    const go = (h) => () => { location.hash = h; };
    const toggle = (id) => () => { location.hash = '#analyze'; const el = $(id); el.checked = el.type === 'radio' ? true : !el.checked; el.dispatchEvent(new Event('change')); };
    const list = [
      [`${t('cmdGo')}: ${t('navSites')}`, '2', go('#sites')],
      [`${t('cmdGo')}: ${t('navAnalyze')}`, '1', go('#analyze')],
      [`${t('cmdGo')}: ${t('navSeries')}`, '3', go('#trends')],
      [`${t('cmdGo')}: ${t('navMethods')}`, '', () => { location.href = 'methods.html'; }],
      [t('run'), 'R', () => { location.hash = '#analyze'; $('runBtn').click(); }],
      [t('tryExample'), '', () => { location.hash = '#analyze'; $('tryBtn').click(); }],
      [t('checkAll'), '', () => { location.hash = '#sites'; checkBatch().catch(() => {}); }],
      [t('fleetReport'), '', () => $('fleetReport').click()],
      [`${t('exportMenu')}: ${t('exportCsvBtn')}`, '', () => exportFleet('csv')],
      [`${t('exportMenu')}: ${t('exportGeoBtn')}`, '', () => exportFleet('geojson')],
      [`${t('exportMenu')}: ${t('exportJsonBtn')}`, '', () => $('exportSites').click()],
      [t('starterFleet'), '', () => { location.hash = '#sites'; $('starterFleet').click(); }],
      [t('drawArea'), 'D', () => { location.hash = '#analyze'; $('drawBtn').click(); }],
      [t('drawPolygon'), 'P', () => { location.hash = '#analyze'; $('polyBtn').click(); }],
      [t('myLocation'), '', () => { location.hash = '#analyze'; $('locBtn').click(); }],
      [`${t('source')}: ${t('srcOptical')}`, '', () => { $('source').value = 'optical'; $('source').dispatchEvent(new Event('change')); }],
      [`${t('source')}: ${t('srcRadar')}`, '', () => { $('source').value = 'radar'; $('source').dispatchEvent(new Event('change')); }],
      [`${t('cmdToggle')}: ${t('layerChange')}`, '', toggle('layerChange')],
      [`${t('cmdToggle')}: ${t('layerPv')}`, '', toggle('layerPv')],
      [`${t('cmdToggle')}: ${t('layerBlink')}`, 'B', toggle('layerBlink')],
      ...(state.result ? [[t('exportCsv'), '', () => $('expCsv').click()], [t('exportGeo'), '', () => $('expGeo').click()], [t('exportPng'), '', () => $('expPng').click()], [t('saveSite'), '', () => $('saveSiteBtn').click()]] : []),
      ...PRESETS.map((p, i) => [`${t('cmdExample')}: ${presetName(p, lang)}`, t('types.' + p.type), () => { location.hash = '#analyze'; $('preset').value = String(i); $('preset').dispatchEvent(new Event('change')); }]),
      ...store.sites.map((s) => [`${t('cmdOpenSite')}: ${s.name}`, t('types.' + s.type), () => { location.hash = '#sites'; setTimeout(() => document.querySelector(`.site[data-id="${CSS.escape(s.id)}"] button[data-act="open"]`)?.click(), 0); }]),
      ...store.sites.map((s) => [`${t('cmdCheckSite')}: ${s.name}`, '', () => { location.hash = '#sites'; setTimeout(() => document.querySelector(`.site[data-id="${CSS.escape(s.id)}"] button[data-act="check"]`)?.click(), 0); }]),
      ...LANGS.filter(([c]) => c !== lang).map(([c, n]) => [`${t('cmdLang')}: ${n}`, '', () => { $('langSel').value = c; $('langSel').dispatchEvent(new Event('change')); }]),
      [t('shortcuts'), '?', () => toast(t('shortcuts'))],
      [t('tourStart'), '', () => startTour()],
    ];
    return list.map(([label, hint, run]) => ({ label, hint, run }));
  }
  function renderCmd() {
    const q = $('cmdInput').value;
    const all = commands();
    cmd.items = q.trim()
      ? all.map((c) => ({ ...c, m: fuzzy(q, c.label) })).filter((c) => c.m).sort((a, b) => b.m.score - a.m.score).slice(0, 14)
      : all.slice(0, 14).map((c) => ({ ...c, m: { hits: [] } }));
    cmd.sel = Math.min(cmd.sel, Math.max(0, cmd.items.length - 1));
    $('cmdList').innerHTML = cmd.items.length
      ? cmd.items.map((c, i) => `<li role="option" id="cmd${i}" data-i="${i}" aria-selected="${i === cmd.sel}"><span>${highlight(c.label, c.m.hits, esc)}</span>${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</li>`).join('')
      : `<li class="empty">${esc(t('cmdEmpty'))}</li>`;
    $('cmdInput').setAttribute('aria-activedescendant', cmd.items.length ? `cmd${cmd.sel}` : '');
    document.getElementById(`cmd${cmd.sel}`)?.scrollIntoView({ block: 'nearest' });
  }
  function openCmd() {
    if ($('cmdDlg').open) return;
    $('cmdInput').value = ''; cmd.sel = 0; renderCmd();
    $('cmdDlg').showModal(); $('cmdInput').focus();
  }
  function runCmd(i) {
    const c = cmd.items[i];
    if (!c) return;
    $('cmdDlg').close();
    c.run();
  }
  $('cmdBtn').addEventListener('click', openCmd);
  $('cmdInput').addEventListener('input', () => { cmd.sel = 0; renderCmd(); });
  $('cmdInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = cmd.items.length || 1;
      cmd.sel = (cmd.sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderCmd();
    } else if (e.key === 'Enter') { e.preventDefault(); runCmd(cmd.sel); }
  });
  $('cmdList').addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) runCmd(Number(li.dataset.i)); });
  $('cmdDlg').addEventListener('click', (e) => { if (e.target === $('cmdDlg')) $('cmdDlg').close(); });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); }
  });

  // Folded sections: remember the search options, and redraw charts that had no width while closed.
  $('advFold').open = !!store.settings.adv;
  $('advFold').addEventListener('toggle', () => { store.setSetting('adv', $('advFold').open); if ($('advFold').open && strip.scenes.length) drawStrip(); });
  $('advFold').querySelector('summary').addEventListener('click', () => { if (isPhone() && !$('advFold').open) { setSheet('full'); setTimeout(() => $('advFold').scrollIntoView({ block: 'start', behavior: 'smooth' }), 320); } });
  $('dsFold').addEventListener('toggle', () => { if ($('dsFold').open && document.body.dataset.view === 'site') renderDossier(); });
  $('importBtn').addEventListener('click', () => $('importFile').click());
  function applyTheme() {
    const th = store.settings.theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = th;
    document.querySelector('meta[name=theme-color]').content = th === 'light' ? '#ffffff' : '#070a16';
    $('themeBtn').textContent = t(th === 'light' ? 'themeDark' : 'themeLight');
  }
  $('themeBtn').addEventListener('click', () => { store.setSetting('theme', store.settings.theme === 'light' ? 'dark' : 'light'); applyTheme(); });
  $('tourBtn').addEventListener('click', () => startTour());
  // Home screen: Android and desktop offer a prompt; on iPhone and iPad the visitor uses the Share menu.
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const apple = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installEvent = null;
  if (apple && !installed) $('installBtn').hidden = false;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('installBtn').hidden = false; });
  window.addEventListener('appinstalled', () => { $('installBtn').hidden = true; });
  $('installBtn').addEventListener('click', async () => {
    if (!installEvent) { toast(t('installApple')); return; }
    installEvent.prompt(); await installEvent.userChoice; installEvent = null; $('installBtn').hidden = true;
  });
  $('navMore').addEventListener('click', (e) => { if (e.target.closest('.menu a, .menu button')) $('navMore').removeAttribute('open'); });

  // keyboard shortcuts (ignored while typing)
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, select, textarea, dialog')) return;
    const k = e.key.toLowerCase();
    if (k === 'r' && !$('view-analyze').hidden && !$('runBtn').disabled) { e.preventDefault(); $('runBtn').click(); }
    else if (k === '/') { e.preventDefault(); location.hash = '#analyze'; $('place').focus(); }
    else if (k === 'd') { e.preventDefault(); $('drawBtn').click(); }
    else if (k === 'p') { e.preventDefault(); $('polyBtn').click(); }
    else if (k === 'b' && state.result) { e.preventDefault(); $('layerBlink').checked = !$('layerBlink').checked; if (!$('layerBlink').checked) $('layerNone').checked = true; applyLayerToggles(); }
    else if (k === '1') location.hash = '#analyze';
    else if (k === '2') location.hash = '#sites';
    else if (k === '3') location.hash = '#trends';
    else if (e.key === '?') toast(t('shortcuts'));
  });

  function applyLang() {
    t = makeT(lang);
    document.documentElement.lang = { zh: 'zh-Hant', ja: 'ja', es: 'es' }[lang] || 'en';
    $('langSel').value = lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria)));
    if (state.batch) $('checkAllBtn').textContent = t('stopChecks');
    const keep = $('preset').value;
    renderPresets(); $('preset').value = keep;
    if (!$('stories').hidden) renderStories();
    renderTypeOptions();
    renderRecent();
    renderChips();
    applyTheme();
    if (!drawing) $('drawBtn').textContent = t('drawArea');
    updatePolyBtn();
    renderSites();
    if (state.result) renderResult();
    renderSeries();
  }
  $('langSel').innerHTML = LANGS.map(([code, name]) => `<option value="${code}">${name}</option>`).join('');
  $('langSel').addEventListener('change', (e) => { lang = e.target.value; store.setSetting('lang', lang); applyLang(); });

  // ---------- helpers ----------
  function toast(msg, action = null) {
    const el = $('toast');
    $('toastMsg').textContent = msg;
    $('toastAct').hidden = !action;
    if (action) { $('toastAct').textContent = action.label; $('toastAct').onclick = () => { el.hidden = true; action.run(); }; }
    el.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => { el.hidden = true; }, action ? 6000 : 3200);
  }
  function fmt(v, d) { return v == null || !Number.isFinite(v) ? '—' : Number(v).toLocaleString({ zh: 'zh-TW', ja: 'ja-JP', es: 'es-ES' }[lang] || 'en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function round(v, d) { return Math.round(v * 10 ** d) / 10 ** d; }
  function clampNum(v, lo, hi, dflt) { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; }
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function safeStorage() { try { const k = '__gs'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return localStorage; } catch { return null; } }

  // ---------- init ----------
  const now = new Date();
  const after = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 10);
  const before = new Date(after.getFullYear() - 1, after.getMonth(), after.getDate());
  $('dAfter').value = ymd(after); $('dBefore').value = ymd(before);
  $('dAfter').max = ymd(now); $('dBefore').max = ymd(now);
  $('sTo').value = ymd(after).slice(0, 7);
  $('sFrom').value = ymd(new Date(after.getFullYear() - 1, after.getMonth(), 1)).slice(0, 7);
  applyLang();
  readHashParams();
  route();
  checkShareHash();
  window.addEventListener('hashchange', checkShareHash);
  const dueAlerts = store.sites.filter((s) => s.alert).length;
  if (dueAlerts) toast(`${t('alertOn')}: ${dueAlerts}`);
  // Tell the user once per visit when saving runs into trouble, with a one-tap backup.
  const saveWarned = new Set();
  const backupAction = () => ({ label: t('exportBtn'), run: () => $('exportSites').click() });
  store.onSaveIssue = (kind) => {
    if (saveWarned.has(kind)) return;
    saveWarned.add(kind);
    toast(t(kind === 'failed' ? 'storageFailed' : 'storageTrimmed'), backupAction());
  };
  if (!store.storage && !navigator.webdriver) setTimeout(() => toast(t('storageOff')), 2500);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  setTimeout(() => pruneFrames(store.sites.map((s) => s.id)), 4000);
  setTimeout(() => autoCheckDue().catch(() => {}), 1500);
  if (!store.settings.toured && !location.hash.includes('share=') && !navigator.webdriver) setTimeout(startTour, 900);
  window.__gridsight = { state, store, pipeline };
}
