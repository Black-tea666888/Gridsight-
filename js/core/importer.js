// Site list import: GeoJSON (points/polygons), CSV (lat/lon or bounds) and GridSight JSON backups.
// Pure functions; returns plain site objects for store.normalizeSite.

import { bboxFromCenter, validBbox, ringBbox, validRing, MAX_SIDE_KM } from './geo.js';

export const MAX_IMPORT = 500;
const DEFAULT_KM = 2;

/** Map free-text asset type to a GridSight site type. */
export function guessType(v) {
  const s = String(v || '').toLowerCase();
  // Short words must stand alone, so "Amsterdam" is not a dam, "Las Vegas" not gas and "Windsor" not wind.
  const w = (re) => new RegExp(`(^|[^a-z])(${re})([^a-z]|$)`).test(s);
  if (/solar|photovolt|太陽|光電|ソーラー/.test(s) || w('pv')) return 'solar';
  if (/turbine|風/.test(s) || w('wind(farm|park|power|s)?')) return 'wind';
  if (/hydro|水力|ダム/.test(s) || w('dams?')) return 'hydro';
  if (/nuclear|核|原子/.test(s)) return 'nuclear';
  if (/batter|storage|儲能|蓄電/.test(s) || w('bess')) return 'storage';
  if (/substation|transmission|變電|変電|電網/.test(s) || w('grid')) return 'substation';
  if (/coal|thermal|火力|燃/.test(s) || w('gas|oil|lng|ccgt|diesel')) return 'thermal';
  if (/construct|工地|建設/.test(s) || w('build|building')) return 'construction';
  return 'other';
}

/** Number from a CSV cell; accepts a decimal comma ("52,37"), as European spreadsheets export. */
export function num(v) {
  return Number(String(v ?? '').trim().replace(/^(-?\d+),(\d+)$/, '$1.$2'));
}

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). Detects ; or tab delimiters. */
export function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].reduce((a, d) => (first.split(d).length > first.split(a).length ? d : a), ',');
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const COLS = {
  name: ['name', 'site', 'site_name', 'plant', 'plant_name', 'project', 'title', '名稱', '名称'],
  type: ['type', 'technology', 'tech', 'fuel', 'primary_fuel', 'category', 'kind', '類型', '类型'],
  lat: ['lat', 'latitude', 'y', '緯度', '纬度'],
  lon: ['lon', 'lng', 'long', 'longitude', 'x', '經度', '经度'],
  size: ['size_km', 'side_km', 'size', 'km'],
  west: ['west', 'minlon', 'min_lon', 'xmin'], south: ['south', 'minlat', 'min_lat', 'ymin'],
  east: ['east', 'maxlon', 'max_lon', 'xmax'], north: ['north', 'maxlat', 'max_lat', 'ymax'],
  baseline: ['baseline', 'baseline_date', 'start_date'],
  threshold: ['threshold', 'alert_pct'], mode: ['mode', 'source'], notes: ['notes', 'note', 'description', 'comment', '備註'],
};

const readMode = (v) => (/radar|\bsar\b|sentinel-?1/i.test(String(v || '')) ? 'radar' : 'optical');

function colIndex(header) {
  const h = header.map((x) => x.trim().toLowerCase().replace(/^﻿/, '').replace(/\s+/g, '_'));
  const idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = h.findIndex((x) => names.includes(x));
  return idx;
}

function sizeKm(v) {
  const n = num(v);
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_SIDE_KM) : DEFAULT_KM;
}

function fromCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { sites: [], skipped: 0 };
  const ix = colIndex(rows[0]);
  const hasPt = ix.lat >= 0 && ix.lon >= 0;
  const hasB = ix.west >= 0 && ix.south >= 0 && ix.east >= 0 && ix.north >= 0;
  if (!hasPt && !hasB) throw new Error('CSV needs lat/lon or west/south/east/north columns');
  // A leading ' that GridSight (or a spreadsheet) added to keep text from running as a formula is dropped.
  const get = (r, k) => (ix[k] >= 0 ? (r[ix[k]] ?? '').trim().replace(/^'(?=[=+@-])/, '') : '');
  const sites = []; let skipped = 0;
  rows.slice(1).forEach((r, i) => {
    let bbox = null;
    if (hasB) bbox = ['west', 'south', 'east', 'north'].map((k) => num(get(r, k)));
    if ((!bbox || !validBbox(bbox)) && hasPt) {
      const lat = num(get(r, 'lat')), lon = num(get(r, 'lon'));
      if (get(r, 'lat') !== '' && get(r, 'lon') !== '' && Math.abs(lat) <= 84 && Math.abs(lon) <= 180) bbox = bboxFromCenter(lat, lon, sizeKm(get(r, 'size')));
    }
    if (!bbox || !validBbox(bbox)) { skipped++; return; }
    sites.push({ name: get(r, 'name') || `Site ${i + 1}`, type: guessType(get(r, 'type')), bbox, mode: readMode(get(r, 'mode')), baselineDate: get(r, 'baseline') || null, threshold: get(r, 'threshold') ? num(get(r, 'threshold')) : undefined, notes: get(r, 'notes') });
  });
  return { sites, skipped };
}

function outerRing(geom) {
  if (!geom || typeof geom !== 'object') return null;
  const c = geom.type === 'Polygon' ? geom.coordinates?.[0] : geom.type === 'MultiPolygon' ? geom.coordinates?.[0]?.[0] : null;
  if (!Array.isArray(c)) return null;
  if (!c.every(Array.isArray)) return null;
  let ring = c.map((p) => [Number(p[0]), Number(p[1])]);
  if (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring = ring.slice(0, -1);
  if (ring.length > 200) { const step = ring.length / 200; ring = Array.from({ length: 200 }, (_, k) => ring[Math.floor(k * step)]); }
  return ring;
}

function fromGeoJson(data) {
  const feats = data.type === 'FeatureCollection' ? data.features : data.type === 'Feature' ? [data] : [];
  const sites = []; let skipped = 0;
  (Array.isArray(feats) ? feats : []).forEach((f, i) => {
    const g = f?.geometry, p = f?.properties || {};
    const lower = Object.fromEntries(Object.entries(p).map(([k, v]) => [k.toLowerCase(), v]));
    const pick = (names) => { for (const n of names) if (lower[n] != null && lower[n] !== '') return String(lower[n]); return ''; };
    const name = pick(COLS.name) || `Site ${i + 1}`;
    const type = guessType(pick(COLS.type) || name);
    let site = null;
    if (g?.type === 'Point') {
      const [lon, lat] = Array.isArray(g.coordinates) ? g.coordinates.map(Number) : [NaN, NaN];
      if (Math.abs(lat) <= 84 && Math.abs(lon) <= 180) site = { bbox: bboxFromCenter(lat, lon, sizeKm(pick(COLS.size))) };
    } else if (g) {
      const ring = outerRing(g);
      if (ring && validRing(ring)) site = { bbox: ringBbox(ring), polygon: ring };
    }
    if (!site || !validBbox(site.bbox)) { skipped++; return; }
    const th = num(pick(COLS.threshold));
    sites.push({ ...site, name, type, mode: readMode(pick(COLS.mode)), baselineDate: pick(COLS.baseline) || null, threshold: Number.isFinite(th) && th > 0 ? th : undefined, notes: pick(COLS.notes) });
  });
  return { sites, skipped };
}

/**
 * Parse an uploaded file into sites. Returns { kind: 'backup'|'geojson'|'csv', sites, skipped }.
 * Backups are returned as { kind: 'backup', text } for store.importJson.
 */
export function parseSitesFile(text, filename = '') {
  const name = filename.toLowerCase();
  const trimmed = text.replace(/^﻿/, '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const data = JSON.parse(trimmed);
    if (data && (data.type === 'FeatureCollection' || data.type === 'Feature')) {
      const r = fromGeoJson(data);
      return { kind: 'geojson', sites: r.sites.slice(0, MAX_IMPORT), skipped: r.skipped + Math.max(0, r.sites.length - MAX_IMPORT) };
    }
    if (data && Array.isArray(data.sites)) return { kind: 'backup', text: trimmed };
    throw new Error('Unrecognised JSON: expected a GeoJSON FeatureCollection or a GridSight backup');
  }
  if (name.endsWith('.json') || name.endsWith('.geojson')) throw new Error('Invalid JSON file');
  const r = fromCsv(trimmed);
  return { kind: 'csv', sites: r.sites.slice(0, MAX_IMPORT), skipped: r.skipped + Math.max(0, r.sites.length - MAX_IMPORT) };
}
