// Export builders: CSV, GeoJSON, JSON backups. Pure functions.

import { bboxToPolygon } from './geo.js';
import { CLASSES, confidence } from './analysis.js';

const CLASS_NAMES = { 1: 'built_or_panel', 2: 'vegetation_loss', 3: 'vegetation_gain', 4: 'water_change', 5: 'other_change', 6: 'radar_increase', 7: 'radar_decrease' };

export function csvEscape(v) {
  if (v == null) return '';
  let s = String(v);
  // Spreadsheets run a cell that starts with = + - @ as a formula. Site names can come from other
  // people's files and links, so text that would be read as a formula is kept as text with a leading '.
  if (typeof v === 'string' && (/^[=+@\t\r]/.test(s) || /^-[^\d.]/.test(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvEscape(r[c])).join(','))].join('\n') + '\n';
}

const r3 = (v) => (v == null ? '' : Math.round(v * 1000) / 1000);

export function resultRow(site, result) {
  const s = result.stats;
  return {
    site: site?.name || '',
    bbox: result.bbox.join(' '),
    before_date: result.before.date,
    after_date: result.after.date,
    before_scene: result.before.id,
    after_scene: result.after.id,
    catalogue: result.provider,
    valid_pct: r3(s.validPct),
    changed_pct: r3(s.changedPct),
    changed_ha: r3(s.changedHa),
    infrastructure_ha: r3(s.infraHa),
    infrastructure_pct: r3(s.infraPct),
    built_or_panel_ha: r3(s.byClassHa.built),
    vegetation_loss_ha: r3(s.byClassHa.vegLoss),
    vegetation_gain_ha: r3(s.byClassHa.vegGain),
    water_change_ha: r3(s.byClassHa.water),
    other_change_ha: r3(s.byClassHa.other),
    possible_building_ha: r3(s.byClassHa.maybe),
    radar_increase_ha: r3(s.byClassHa.radarUp),
    radar_decrease_ha: r3(s.byClassHa.radarDown),
    mode: result.mode || 'optical',
    confidence: result.stats && result.before ? confidence(result).level : '',
    ndvi_before: r3(s.ndviBefore),
    ndvi_after: r3(s.ndviAfter),
    ndbi_before: r3(s.ndbiBefore),
    ndbi_after: r3(s.ndbiAfter),
  };
}

export function seriesRows(site, series) {
  return series.map((p) => ({
    site: site?.name || '',
    month: p.month,
    scene_date: p.date || '',
    scene: p.id || '',
    valid_pct: r3(p.validPct),
    ndvi: r3(p.ndvi),
    ndbi: r3(p.ndbi),
    ndwi: r3(p.ndwi),
    vv_db: r3(p.vvDb),
    vh_db: r3(p.vhDb),
  }));
}

/**
 * GeoJSON with the AOI polygon and changed pixels as points (thinned to maxPoints).
 * toLonLat maps grid (col,row) centre to [lon, lat].
 */
export function toGeoJson(result, toLonLat, maxPoints = 5000) {
  const features = [{
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: bboxToPolygon(result.bbox) },
    properties: { kind: 'area_of_interest', ...resultRow(null, result) },
  }];
  const { classes, width, height } = result;
  const idx = [];
  for (let i = 0; i < classes.length; i++) if (CLASS_NAMES[classes[i]]) idx.push(i);
  const step = Math.max(1, Math.ceil(idx.length / maxPoints));
  for (let k = 0; k < idx.length; k += step) {
    const i = idx[k];
    const col = i % width, row = Math.floor(i / width);
    const [lon, lat] = toLonLat(col + 0.5, row + 0.5, width, height);
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [round6(lon), round6(lat)] },
      properties: { kind: 'changed_pixel', change: CLASS_NAMES[classes[i]], sample_every: step },
    });
  }
  for (const [rank, hs] of (result.hotspots || []).entries()) {
    const c = [[hs.x0, hs.y0], [hs.x1, hs.y0], [hs.x1, hs.y1], [hs.x0, hs.y1], [hs.x0, hs.y0]].map(([x, y]) => toLonLat(x, y, width, height).map(round6));
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [c] },
      properties: { kind: 'hotspot', rank: rank + 1, change: CLASS_NAMES[hs.cls], area_ha: Math.round(hs.areaHa * 1000) / 1000 },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** Linear grid → lon/lat mapping over a bbox (approximation suitable for small areas). */
export function linearLonLat(bbox) {
  return (x, y, w, h) => [bbox[0] + ((bbox[2] - bbox[0]) * x) / w, bbox[3] - ((bbox[3] - bbox[1]) * y) / h];
}

export function safeFileName(s) {
  return String(s || 'gridsight').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'gridsight';
}

export { CLASSES };

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}
