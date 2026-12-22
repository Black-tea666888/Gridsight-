import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import proj4 from 'proj4';
import * as geo from '../js/core/geo.js';
import * as stac from '../js/core/stac.js';
import * as an from '../js/core/analysis.js';
import * as ex from '../js/core/exporters.js';
import { SiteStore, migrate, normalizeSite, dueSites, STORE_KEY, encodeShare, decodeShare } from '../js/core/store.js';
import { makeT, STRINGS, detectLang } from '../js/core/i18n.js';

test('bboxFromCenter gives a square of the requested size', () => {
  const b = geo.bboxFromCenter(23.13, 120.09, 3);
  const s = geo.bboxSizeKm(b);
  assert.ok(Math.abs(s.w - 3) < 0.01 && Math.abs(s.h - 3) < 0.01);
  assert.ok(geo.validBbox(b));
  assert.ok(!geo.validBbox(geo.bboxFromCenter(23, 120, 30)));
  assert.ok(!geo.validBbox([1, 2, 1, 3]));
});

test('UTM projection strings and EPSG lookup', () => {
  assert.match(geo.utmProjString(32651), /zone=51 /);
  assert.match(geo.utmProjString(32733), /zone=33 \+south/);
  assert.throws(() => geo.utmProjString(3857));
  assert.equal(geo.itemEpsg({ properties: { 'proj:epsg': 32651 } }), 32651);
  assert.equal(geo.itemEpsg({ properties: { 'proj:code': 'EPSG:32618' } }), 32618);
  assert.equal(geo.itemEpsg({ properties: {} }), null);
});

test('projected window lands on the right pixels', () => {
  const def = geo.utmProjString(32651);
  const b = geo.bboxFromCenter(23.13, 120.09, 2);
  const pb = geo.projectBbox(b, (p) => proj4('EPSG:4326', def, p));
  assert.ok(Math.abs(pb[2] - pb[0] - 2000) < 60);
  const origin = [pb[0] - 1000, pb[3] + 500];
  const win = geo.pixelWindow(pb, origin, [10, -10], 10980, 10980);
  assert.deepEqual(win.slice(0, 2), [100, 50]);
  assert.ok(win[2] - win[0] >= 200 && win[2] - win[0] <= 205);
  assert.equal(geo.pixelWindow(pb, [pb[2] + 10, pb[3]], [10, -10], 100, 100), null);
  const g = geo.gridSize([0, 0, 20000, 10000], 10, 800);
  assert.deepEqual([g.width, g.height], [800, 400]);
  assert.equal(g.pixelM, 25);
});

test('parseBboxString', () => {
  assert.deepEqual(geo.parseBboxString('1, 2 ,3;4'), [1, 2, 3, 4]);
  assert.equal(geo.parseBboxString('1,2,3'), null);
});

test('date helpers', () => {
  assert.equal(stac.dateWindow('2024-03-10', 5), '2024-03-05T00:00:00Z/2024-03-15T23:59:59Z');
  assert.equal(stac.monthInterval('2024-02'), '2024-02-01T00:00:00Z/2024-02-29T23:59:59Z');
  assert.deepEqual(stac.monthSteps('2024-11-01', '2025-02-01'), ['2024-11', '2024-12', '2025-01', '2025-02']);
  const thin = stac.monthSteps('2020-01-01', '2024-12-01', 6);
  assert.equal(thin.length, 6);
  assert.equal(thin[0], '2020-01');
  assert.equal(thin[5], '2024-12');
  assert.equal(stac.ymd(new Date(2026, 0, 5)), '2026-01-05');
});

test('rankItems prefers full coverage, then cloud, then date', () => {
  const p = stac.PROVIDERS.earthsearch;
  const bbox = [0, 0, 1, 1];
  const mk = (id, cloud, date, ib = [-1, -1, 2, 2]) => ({ id, bbox: ib, properties: { 'eo:cloud_cover': cloud, datetime: `${date}T10:00:00Z` } });
  const items = [mk('a', 5, '2024-01-01'), mk('b', 1, '2024-01-20'), mk('c', 1, '2024-01-11'), mk('d', 0, '2024-01-10', [0.5, 0, 2, 1]), mk('e', 0, '2024-01-10', [5, 5, 6, 6])];
  assert.deepEqual(stac.rankItems(items, bbox, p, '2024-01-10').map((i) => i.id), ['c', 'b', 'a']);
});

test('scaleOffset honours raster:bands and processing baseline', () => {
  assert.deepEqual(stac.scaleOffset({ properties: {} }, { 'raster:bands': [{ scale: 0.0001, offset: -0.1 }] }), { scale: 0.0001, offset: -0.1 });
  assert.deepEqual(stac.scaleOffset({ properties: { 'earthsearch:boa_offset_applied': true, 's2:processing_baseline': '05.09' } }, { 'raster:bands': [{ scale: 0.0001, offset: -0.1 }] }), { scale: 0.0001, offset: 0 });
  assert.deepEqual(stac.scaleOffset({ properties: { 's2:processing_baseline': '05.09' } }, {}), { scale: 1e-4, offset: -0.1 });
  assert.deepEqual(stac.scaleOffset({ properties: { 's2:processing_baseline': '03.01' } }, {}), { scale: 1e-4, offset: 0 });
});

test('StacClient falls back to the second provider and signs hrefs', async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push(url);
    if (url.includes('element84')) throw new TypeError('Failed to fetch');
    if (url.includes('/token/')) return { ok: true, json: async () => ({ token: 'st=1&sig=x', 'msft:expiry': '2999-01-01T00:00:00Z' }) };
    return { ok: true, json: async () => ({ features: [{ id: 'x', bbox: [-1, -1, 2, 2], properties: { 'eo:cloud_cover': 3, datetime: '2024-01-01T00:00:00Z' } }] }) };
  };
  const c = new stac.StacClient(fake);
  const r = await c.search([0, 0, 1, 1], 'x', 30, '2024-01-01');
  assert.equal(r.provider.id, 'planetary');
  assert.equal(r.items[0].id, 'x');
  assert.equal(await c.signHref(r.provider, 'https://acct.blob.core.windows.net/cont/b.tif'), 'https://acct.blob.core.windows.net/cont/b.tif?st=1&sig=x');
  assert.ok(calls.some((u) => u.endsWith('/sas/v1/token/acct/cont')), 'token requested per account/container');
  assert.equal(await c.signHref(stac.PROVIDERS.earthsearch, 'https://a/b.tif'), 'https://a/b.tif');
  await assert.rejects(new stac.StacClient(async () => { throw new TypeError('down'); }).search([0, 0, 1, 1], 'x', 30), /All catalogues failed/);
});

test('classifyPixel covers each class', () => {
  const base = { red: 0.05, nir: 0.35, swir: 0.2, ndvi: 0.75, ndbi: -0.27, ndwi: -0.6 };
  assert.equal(an.classifyPixel(base, base), an.CLASSES.NONE);
  // vegetation cleared to bright bare/panel surface
  const built = { red: 0.2, nir: 0.22, swir: 0.32, ndvi: an.nd(0.22, 0.2), ndbi: an.nd(0.32, 0.22), ndwi: -0.2 };
  assert.equal(an.classifyPixel(base, built), an.CLASSES.BUILT);
  const loss = { red: 0.1, nir: 0.25, swir: 0.15, ndvi: an.nd(0.25, 0.1), ndbi: an.nd(0.15, 0.25), ndwi: -0.5 };
  assert.equal(an.classifyPixel(base, loss), an.CLASSES.VEG_LOSS);
  assert.equal(an.classifyPixel(loss, base), an.CLASSES.VEG_GAIN);
  const water = { red: 0.03, nir: 0.02, swir: 0.01, ndvi: -0.2, ndbi: -0.3, ndwi: 0.4 };
  assert.equal(an.classifyPixel(base, water), an.CLASSES.WATER);
  const dark = { red: 0.05, nir: 0.35, swir: 0.2, ndvi: 0.75, ndbi: -0.27, ndwi: -0.6 };
  const brighter = { red: 0.1, nir: 0.42, swir: 0.27, ndvi: an.nd(0.42, 0.1), ndbi: an.nd(0.27, 0.42), ndwi: -0.6 };
  assert.equal(an.classifyPixel(dark, brighter), an.CLASSES.OTHER);
});

function scene(n, f) {
  const s = { red: new Float32Array(n), green: new Float32Array(n), blue: new Float32Array(n), nir: new Float32Array(n), swir: new Float32Array(n), raw0: new Uint8Array(n), scl: new Uint8Array(n).fill(4) };
  for (let i = 0; i < n; i++) f(s, i);
  return s;
}

test('compare computes areas and masks clouds', () => {
  const n = 100;
  const veg = (s, i) => { s.red[i] = 0.05; s.green[i] = 0.08; s.blue[i] = 0.04; s.nir[i] = 0.35; s.swir[i] = 0.2; };
  const before = scene(n, veg);
  const after = scene(n, (s, i) => {
    veg(s, i);
    if (i < 20) { s.red[i] = 0.2; s.nir[i] = 0.22; s.swir[i] = 0.32; }
    if (i >= 90) s.scl[i] = 9; // cloud
  });
  const r = an.compare(before, after, 100);
  assert.equal(r.stats.validPct, 90);
  assert.equal(r.classes[0], an.CLASSES.BUILT);
  assert.equal(r.classes[95], an.CLASSES.INVALID);
  assert.ok(Math.abs(r.stats.changedPct - (20 / 90) * 100) < 1e-9);
  assert.ok(Math.abs(r.stats.byClassHa.built - 0.2) < 1e-9);
  assert.ok(an.shouldAlert(r.stats, 5));
  assert.ok(!an.shouldAlert(r.stats, 50));
  assert.ok(!an.shouldAlert({ ...r.stats, validPct: 10 }, 5));
  const sum = an.sceneSummary(before);
  assert.equal(sum.validPct, 100);
  assert.ok(Math.abs(sum.ndvi - an.nd(0.35, 0.05)) < 1e-6);
  const rgba = an.trueColor(before, 10, 10);
  assert.equal(rgba.length, 400);
  assert.equal(an.classOverlay(r.classes)[3], 200);
});

test('nodata pixels are invalid', () => {
  const s = scene(4, (x, i) => { x.red[i] = 0.1; x.nir[i] = 0.3; x.raw0[i] = i === 0 ? 1 : 0; });
  s.scl = null;
  assert.deepEqual(Array.from(an.validMask(null, s)), [0, 1, 1, 1]);
});

test('exporters', () => {
  assert.equal(ex.csvEscape('a,"b"'), '"a,""b"""');
  assert.equal(ex.toCsv([{ a: 1, b: 'x' }]), 'a,b\n1,x\n');
  const result = {
    bbox: [0, 0, 1, 1], width: 2, height: 2, classes: Uint8Array.from([0, 1, 2, 255]), provider: 'P',
    before: { date: '2024-01-01', id: 'A' }, after: { date: '2025-01-01', id: 'B' },
    stats: { validPct: 75, changedPct: 66.6666, changedHa: 0.02, byClassHa: { built: 0.01, vegLoss: 0.01, vegGain: 0, water: 0, other: 0 }, ndviBefore: 0.5, ndviAfter: 0.4, ndbiBefore: -0.1, ndbiAfter: 0 },
  };
  const row = ex.resultRow({ name: 'S' }, result);
  assert.equal(row.changed_pct, 66.667);
  const gj = ex.toGeoJson(result, ex.linearLonLat(result.bbox));
  assert.equal(gj.features.length, 3);
  assert.deepEqual(gj.features[1].geometry.coordinates, [0.75, 0.75]);
  assert.equal(gj.features[1].properties.change, 'built_or_panel');
  assert.equal(ex.safeFileName('a/b: c?'), 'ab_c');
  assert.equal(ex.seriesRows(null, [{ month: '2024-01', ndvi: 0.12345 }])[0].ndvi, 0.123);
});

class MemStorage { constructor() { this.m = {}; } getItem(k) { return this.m[k] ?? null; } setItem(k, v) { this.m[k] = String(v); } }

test('SiteStore CRUD, history, import/export', () => {
  const mem = new MemStorage();
  const st = new SiteStore(mem);
  const s = st.addSite({ name: 'Farm', type: 'solar', bbox: [120, 23, 120.02, 23.02], threshold: 4 });
  assert.equal(st.sites.length, 1);
  st.addCheck(s.id, { changedPct: 6, alert: true });
  assert.equal(st.getSite(s.id).alert, true);
  st.acknowledge(s.id);
  assert.equal(st.getSite(s.id).alert, false);
  st.updateSite(s.id, { name: 'Farm 2' });
  assert.equal(new SiteStore(mem).getSite(s.id).name, 'Farm 2');
  const json = st.exportJson();
  const st2 = new SiteStore(new MemStorage());
  assert.equal(st2.importJson(json), 1);
  assert.equal(st2.importJson(json), 1);
  assert.equal(st2.sites.length, 1);
  assert.throws(() => st.addSite({ name: 'bad', bbox: [0, 0, 5, 5] }));
  assert.ok(st.removeSite(s.id));
  assert.equal(normalizeSite({ bbox: [120, 23, 120.02, 23.02], type: 'nope', threshold: -1 }).type, 'other');
  assert.equal(migrate(null).sites.length, 0);
  mem.setItem(STORE_KEY, '{broken');
  assert.equal(new SiteStore(mem).sites.length, 0);
  assert.equal(new SiteStore(null).save(), false);
  const now = Date.parse('2026-01-10T00:00:00Z');
  assert.deepEqual(dueSites([{ id: 1, lastCheckedAt: null }, { id: 2, lastCheckedAt: '2026-01-09T00:00:00Z' }, { id: 3, lastCheckedAt: '2025-12-01T00:00:00Z' }], 7, now).map((x) => x.id), [1, 3]);
});

test('i18n keys match between languages', () => {
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, p + k + '.') : [p + k]));
  for (const l of ['zh', 'ja', 'es']) assert.deepEqual(keys(STRINGS[l]).sort(), keys(STRINGS.en).sort(), l);
  assert.equal(detectLang(null, 'ja-JP'), 'ja');
  assert.equal(detectLang(null, 'es-MX'), 'es');
  assert.equal(detectLang('fr', 'fr-FR'), 'en');
  const t = makeT('zh');
  assert.equal(t('types.solar'), '太陽能');
  assert.equal(makeT('en')('imported', { n: 3 }), 'Imported 3 places');
  assert.equal(detectLang(null, 'zh-TW'), 'zh');
  assert.equal(detectLang('en', 'zh-TW'), 'en');
});

test('Pipeline retries the next catalogue when imagery reads fail', async () => {
  const { Pipeline } = await import('../js/core/pipeline.js');
  const used = [];
  const mkItem = (id, date) => ({ id, bbox: [-1, -1, 2, 2], properties: { datetime: `${date}T00:00:00Z`, 'eo:cloud_cover': 1, 'proj:epsg': 32651 }, assets: {} });
  const stacFake = {
    async search(bbox, dt, mc, target, order) { return { provider: stac.PROVIDERS[order[0]], items: [mkItem(target + order[0], target)] }; },
    async signHref(p, h) { return h; },
  };
  const n = 4;
  const bands = () => ({ red: new Float32Array(n).fill(0.05), green: new Float32Array(n).fill(0.08), blue: new Float32Array(n).fill(0.04), nir: new Float32Array(n).fill(0.35), swir: new Float32Array(n).fill(0.2), raw0: new Uint8Array(n), scl: null });
  const readerFake = {
    gridFor: () => ({ projBbox: [0, 0, 20, 20], width: 2, height: 2, pixelM: 10 }),
    async readScene(provider) { used.push(provider.id); if (provider.id === 'earthsearch') throw new TypeError('Failed to fetch'); return bands(); },
  };
  const r = await new Pipeline({ stac: stacFake, reader: readerFake }).analyze({ confirm: false, bbox: [0, 0, 1, 1], beforeDate: '2024-01-01', afterDate: '2025-01-01' });
  assert.equal(r.providerId, 'planetary');
  assert.deepEqual(used, ['earthsearch', 'earthsearch', 'planetary', 'planetary']); // both dates load together
  assert.equal(r.stats.changedPct, 0);
});

test('hotspots groups connected change pixels', () => {
  const w = 10, h = 6;
  const c = new Uint8Array(w * h);
  // 3x3 built block at (1,1)
  for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) c[y * w + x] = 1;
  // 2x3 vegetation loss block at (7,2), plus one diagonal neighbour
  for (let y = 2; y <= 4; y++) for (let x = 7; x <= 8; x++) c[y * w + x] = 2;
  c[5 * w + 9] = 2;
  c[0 * w + 9] = 3; // lone pixel, below minPixels
  c[5 * w + 0] = 255; // invalid ignored
  const hs = an.hotspots(c, w, h, 2);
  assert.equal(hs.length, 2);
  assert.deepEqual([hs[0].pixels, hs[0].cls, hs[0].x0, hs[0].y0, hs[0].x1, hs[0].y1], [9, 1, 1, 1, 4, 4]);
  assert.equal(hs[0].cx, 2.5);
  assert.deepEqual([hs[1].pixels, hs[1].cls], [7, 2]);
});

test('recent analyses are de-duplicated and capped', () => {
  const st = new SiteStore(new MemStorage());
  const bbox = [120, 23, 120.02, 23.02];
  for (let i = 0; i < 12; i++) st.addRecent({ bbox, before: '2024-01-01', after: `2025-01-${String(i + 1).padStart(2, '0')}`, changedHa: i });
  assert.equal(st.recent.length, 10);
  assert.equal(st.recent[0].after, '2025-01-12');
  st.addRecent({ bbox, before: '2024-01-01', after: '2025-01-05', changedHa: 99 });
  assert.equal(st.recent.length, 10);
  assert.equal(st.recent[0].changedHa, 99);
  assert.equal(migrate({ recent: [{ bbox: [0, 0, 9, 9], before: '2024-01-01', after: '2025-01-01' }] }).recent.length, 0);
  st.clearRecent();
  assert.equal(st.recent.length, 0);
});

test('site lists round-trip through a share code', () => {
  const sites = [
    normalizeSite({ name: '七股光電 Farm', type: 'solar', bbox: [120.07, 23.11, 120.11, 23.15], threshold: 4, baselineDate: '2024-01-01', history: [{ x: 1 }] }),
    normalizeSite({ name: 'Wind', type: 'wind', bbox: [-118.4, 35.0, -118.3, 35.1], threshold: 7 }),
  ];
  const code = encodeShare(sites);
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  const back = decodeShare(code);
  assert.equal(back.length, 2);
  assert.equal(back[0].name, '七股光電 Farm');
  assert.deepEqual(back[0].bbox, [120.07, 23.11, 120.11, 23.15]);
  assert.equal(back[0].baselineDate, '2024-01-01');
  assert.equal(back[0].history.length, 0);
  assert.notEqual(back[0].id, sites[0].id);
  assert.equal(back[1].threshold, 7);
  assert.deepEqual(decodeShare('not-valid!!'), []);
  assert.deepEqual(decodeShare(''), []);
});

test('polygon helpers rasterize and validate', () => {
  const tri = [[0, 0], [0.01, 0], [0, 0.01]];
  assert.ok(geo.pointInRing(0.002, 0.002, tri));
  assert.ok(!geo.pointInRing(0.009, 0.009, tri));
  const m = geo.polygonMask(tri, [0, 0, 0.01, 0.01], 10, 10);
  const inside = m.reduce((s, v) => s + v, 0);
  assert.ok(inside >= 40 && inside <= 55, inside);
  assert.equal(m[9 * 10 + 0], 1); // bottom-left inside
  assert.equal(m[0 * 10 + 9], 0); // top-right outside
  assert.deepEqual(geo.ringBbox(tri), [0, 0, 0.01, 0.01]);
  assert.ok(geo.validRing(tri));
  assert.ok(!geo.validRing([[0, 0], [1, 1]]));
  assert.ok(!geo.validRing([[0, 0], [1, 0], [0, 1]]));
  const sq = [[120, 23], [120.01, 23], [120.01, 23.01], [120, 23.01]];
  const ha = geo.ringAreaHa(sq);
  assert.ok(Math.abs(ha - 1.0247 * 110.574 * 1.0) < 2, ha);
});

test('solar panel test and polygon-limited comparison', () => {
  const n = 16; // four pixels of panels, the rest stays green
  const mk = (vals) => ({ ...Object.fromEntries(['blue', 'green', 'red', 'nir', 'swir'].map((k) => [k, new Float32Array(n).fill(vals[k])])), raw0: new Uint8Array(n), scl: new Uint8Array(n).fill(4) });
  const veg = mk({ blue: 0.04, green: 0.08, red: 0.05, nir: 0.35, swir: 0.2 });
  const pv = mk({ blue: 0.09, green: 0.09, red: 0.08, nir: 0.11, swir: 0.1 });
  const after = mk({ blue: 0.04, green: 0.08, red: 0.05, nir: 0.35, swir: 0.2 });
  for (const k of ['blue', 'green', 'red', 'nir', 'swir']) after[k].set(pv[k].slice(0, 4));
  const r = an.compare(veg, after, 100, an.DEFAULT_THRESHOLDS, { aoiMask: Uint8Array.from({ length: n }, (_, i) => (i < 3 ? 1 : 0)) });
  assert.equal(r.stats.pixels, 3);
  assert.equal(r.classes[3], an.CLASSES.OUTSIDE);
  assert.equal(r.classes[0], an.CLASSES.BUILT);
  assert.deepEqual(Array.from(r.pv.slice(0, 4)), [2, 2, 2, 0]);
  assert.ok(Math.abs(r.stats.newPvHa - 0.03) < 1e-9);
  assert.equal(an.classOverlay(r.classes)[3 * 4 + 3], 0);
  const same = an.compare(pv, pv, 100);
  assert.equal(same.stats.newPvHa, 0);
  assert.equal(same.stats.newPvHa, 0);
  assert.deepEqual(Array.from(an.pvOverlay(Uint8Array.from([0, 1, 2])).slice(4, 12)), [31, 60, 255, 220, 255, 90, 31, 220]);
});

test('site report escapes text and charts history', async () => {
  const { siteReportHtml, historySvg } = await import('../js/core/report.js');
  const site = normalizeSite({ name: '<b>Farm</b> & co', type: 'solar', bbox: [120, 23, 120.02, 23.02], threshold: 5, baselineDate: '2024-01-01', notes: 'x<script>',
    history: [{ before: '2024-01-01', after: '2025-01-01', changedPct: 2, changedHa: 3, validPct: 90 }, { before: '2024-01-01', after: '2025-06-01', changedPct: 8, changedHa: 12, validPct: 95, alert: true }] });
  site.alert = true;
  const html = siteReportHtml(site, makeT('en'), { before: 'data:image/png;base64,AA' });
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('&lt;b&gt;Farm&lt;/b&gt; &amp; co'));
  assert.ok(!html.includes('x<script>'));
  assert.ok(html.includes('New building found'));
  assert.equal((html.match(/<tr><td>/g) || []).length, 2);
  assert.ok(html.indexOf('2025-06-01') < html.lastIndexOf('2025-01-01'), 'newest check first in table');
  const svg = historySvg(site.history, 5);
  assert.equal((svg.match(/<circle/g) || []).length, 2);
  assert.ok(svg.includes('#ff5a1f'));
  assert.equal(historySvg([], 5), '');
});

test('downsampleRgba keeps aspect and samples pixels', () => {
  const w = 8, h = 4, src = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { src[i * 4] = i; src[i * 4 + 3] = 255; }
  const d = an.downsampleRgba(src, w, h, 4);
  assert.deepEqual([d.width, d.height], [4, 2]);
  assert.equal(d.rgba[0], 1 * 8 + 1);
  assert.equal(d.rgba[3], 255);
  const same = an.downsampleRgba(src, w, h, 10);
  assert.equal(same.rgba, src);
});

test('radar change detection with speckle filter and orbit matching', () => {
  const w = 6, h = 6, n = w * h;
  const flat = (v) => ({ vv: new Float32Array(n).fill(v), vh: new Float32Array(n).fill(v / 5) });
  const before = flat(0.05);
  const after = flat(0.05);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { after.vv[y * w + x] = 0.5; after.vh[y * w + x] = 0.1; } // +10 dB block
  after.vv[35] = 0; // no data
  const r = an.compareRadar(before, after, w, h, 100, 3);
  assert.equal(r.classes[0], an.CLASSES.RADAR_UP);
  assert.equal(r.classes[5 * w + 0], an.CLASSES.NONE);
  assert.ok(r.stats.byClassHa.radarUp > 0);
  assert.equal(r.stats.byClassHa.radarDown, 0);
  assert.ok(r.stats.validPct > 95);
  const down = an.compareRadar(after, before, w, h, 100, 3);
  assert.equal(down.classes[0], an.CLASSES.RADAR_DOWN);
  const job = an.analyzeRadarPair(before, after, 100, 3, w, h);
  assert.equal(job.rawHotspots.length, 1);
  assert.equal(job.rawHotspots[0].cls, an.CLASSES.RADAR_UP);
  const img = an.radarImage(before, w, h);
  assert.equal(img[3], 255);
  assert.ok(Math.abs(an.toDb(0.1) + 10) < 1e-9);
  const o = (ro, st) => ({ properties: { 'sat:relative_orbit': ro, 'sat:orbit_state': st } });
  assert.ok(stac.sameOrbit(o(69, 'ascending'), o(69, 'ascending')));
  assert.ok(!stac.sameOrbit(o(69, 'ascending'), o(69, 'descending')));
  const body = stac.buildSearchBody(stac.PROVIDERS.s1, [0, 0, 1, 1], 'x', 30);
  assert.equal(body.query, undefined);
});

test('radar pipeline pairs scenes on the same orbit', async () => {
  const { Pipeline } = await import('../js/core/pipeline.js');
  const mk = (id, date, ro, st) => ({ id, bbox: [-1, -1, 2, 2], properties: { datetime: `${date}T00:00:00Z`, 'proj:epsg': 32651, 'sat:relative_orbit': ro, 'sat:orbit_state': st }, assets: {} });
  const stacFake = {
    async search(bbox, dt, mc, target, order) {
      assert.deepEqual(order, ['s1']);
      return { provider: stac.PROVIDERS.s1, items: target.startsWith('2024') ? [mk('b1', '2024-01-02', 69, 'descending'), mk('b2', '2024-01-05', 142, 'ascending')] : [mk('a1', '2025-01-03', 142, 'ascending')] };
    },
    async signHref(p, h) { return h; },
  };
  const n = 4;
  const readerFake = {
    gridFor: () => ({ projBbox: [0, 0, 20, 20], width: 2, height: 2, pixelM: 10 }),
    async readRadar(p, item) { return { vv: new Float32Array(n).fill(item.id === 'a1' ? 0.5 : 0.05), vh: new Float32Array(n).fill(0.01) }; },
  };
  const r = await new Pipeline({ stac: stacFake, reader: readerFake }).analyzeRadar({ bbox: [0, 0, 1, 1], beforeDate: '2024-01-01', afterDate: '2025-01-01' });
  assert.equal(r.mode, 'radar');
  assert.equal(r.before.id, 'b2');
  assert.equal(r.after.id, 'a1');
  assert.equal(r.stats.changedPct, 100);
  const bad = { ...stacFake, async search(b, d, m, target) { return { provider: stac.PROVIDERS.s1, items: target.startsWith('2024') ? [mk('b1', '2024-01-02', 69, 'descending')] : [mk('a1', '2025-01-03', 142, 'ascending')] }; } };
  await assert.rejects(new Pipeline({ stac: bad, reader: readerFake }).analyzeRadar({ bbox: [0, 0, 1, 1], beforeDate: '2024-01-01', afterDate: '2025-01-01' }), (e) => e.code === 'noOrbitMatch');
});

test('radar summary and radar trend series', async () => {
  const s = an.radarSummary({ vv: Float32Array.from([0.1, 0.1, 0]), vh: Float32Array.from([0.01, 0, 0]) });
  assert.ok(Math.abs(s.vvDb + 10) < 1e-6);
  assert.ok(Math.abs(s.vhDb + 20) < 1e-6);
  assert.ok(Math.abs(s.validPct - 66.666) < 0.01);
  const { Pipeline } = await import('../js/core/pipeline.js');
  const mk = (id, date, ro) => ({ id, bbox: [-1, -1, 2, 2], properties: { datetime: `${date}T00:00:00Z`, 'proj:epsg': 32651, 'sat:relative_orbit': ro, 'sat:orbit_state': 'ascending' }, assets: {} });
  const stacFake = {
    async search(b, interval, mc, target, order) {
      assert.deepEqual(order, ['s1']);
      const m = target.slice(0, 7);
      return { provider: stac.PROVIDERS.s1, items: m === '2024-02' ? [mk('x', '2024-02-03', 69), mk('y', '2024-02-09', 142)] : [mk(`s${m}`, `${m}-05`, 142)] };
    },
    async signHref(p, h) { return h; },
  };
  const readerFake = { gridFor: () => ({ projBbox: [0, 0, 20, 20], width: 2, height: 2, pixelM: 10 }), async readRadar() { return { vv: new Float32Array(4).fill(0.1), vh: new Float32Array(4).fill(0.01) }; } };
  const pts = await new Pipeline({ stac: stacFake, reader: readerFake }).series({ bbox: [0, 0, 1, 1], from: '2024-01-01', to: '2024-03-01', mode: 'radar', frames: true });
  assert.deepEqual(pts.map((p) => p.id), ['s2024-01', 'y', 's2024-03']);
  assert.ok(pts.every((p) => p.mode === 'radar' && Math.abs(p.vvDb + 10) < 1e-6 && p.frame));
});

test('optical pipeline skips scenes that are cloudy over the area', async () => {
  const { Pipeline } = await import('../js/core/pipeline.js');
  const mk = (id, date) => ({ id, bbox: [-1, -1, 2, 2], properties: { datetime: `${date}T00:00:00Z`, 'eo:cloud_cover': 1, 'proj:epsg': 32651 }, assets: {} });
  const stacFake = {
    async search(bbox, dt, mc, target, order) {
      const p = stac.PROVIDERS[(order || ['earthsearch'])[0]];
      return { provider: p, items: target.startsWith('2024') ? [mk('b-cloudy', '2024-01-01'), mk('b-clear', '2024-01-06')] : [mk('a-clear', '2025-01-01')] };
    },
    async signHref(p, h) { return h; },
  };
  const n = 4, read = [];
  const bands = (cloudy) => ({ red: new Float32Array(n).fill(0.05), green: new Float32Array(n).fill(0.08), blue: new Float32Array(n).fill(0.04), nir: new Float32Array(n).fill(0.35), swir: new Float32Array(n).fill(0.2), raw0: new Uint8Array(n), scl: new Uint8Array(n).fill(cloudy ? 9 : 4) });
  const readerFake = {
    gridFor: () => ({ projBbox: [0, 0, 20, 20], width: 2, height: 2, pixelM: 10 }),
    async readScene(p, item) { read.push(item.id); return bands(item.id.includes('cloudy')); },
  };
  const r = await new Pipeline({ stac: stacFake, reader: readerFake }).analyze({ confirm: false, bbox: [0, 0, 1, 1], beforeDate: '2024-01-01', afterDate: '2025-01-01' });
  assert.deepEqual([...read].sort(), ['a-clear', 'b-clear', 'b-cloudy']);
  assert.equal(r.before.id, 'b-clear');
  assert.equal(r.before.clearPct, 100);
  const allCloud = { ...readerFake, async readScene() { return bands(true); } };
  await assert.rejects(new Pipeline({ stac: stacFake, reader: allCloud }).analyze({ confirm: false, bbox: [0, 0, 1, 1], beforeDate: '2024-01-01', afterDate: '2025-01-01' }), (e) => e.code === 'allCloud');
});

const real = JSON.parse(readFileSync(new URL('./real-pixels.json', import.meta.url))).sites;
function realScene(v) {
  const n = v.length / 9, o = { raw0: new Uint8Array(n), scl: new Uint8Array(n), blue: new Float32Array(n) };
  ['green', 'red', 'nir', 'swir'].forEach((k, j) => { o[k] = Float32Array.from({ length: n }, (_, i) => parseInt(v.substr(i * 9 + 1 + 2 * j, 2), 36) / 2000); });
  for (let i = 0; i < n; i++) o.scl[i] = parseInt(v[i * 9], 16);
  o.valid = an.validMask(o.scl, o);
  return o;
}

test('real pixels: solar parks are found, farmland and dry grassland are not mistaken for building', async () => {
  const B = await import('../js/core/build.js');
  const share = (site, date) => { const d = Object.keys(real[site]); return an.compare(realScene(real[site][d[0]]), realScene(real[site][date]), 1e4).stats; };
  assert.ok(share('benban', '2020-02-05').infraPct > 24 && share('benban', '2020-02-05').infraPct < 32, 'Benban, Egypt: about 28% of the box is panels');
  assert.ok(share('benban', '2020-02-05').newPvHa > 150);
  for (const d of Object.keys(real.iowa).slice(1)) assert.ok(share('iowa', d).infraPct < 25, `Iowa ${d} ${share('iowa', d).infraPct}`);
  const timeline = (site) => { const d = Object.keys(real[site]); return B.buildCurve(B.detectBuilt(d.map((x) => realScene(real[site][x])), 26, 26), d.slice(1), 1).ha; };
  assert.ok(timeline('iowa').at(-1) / 676 < 0.01, 'farmland');
  assert.ok(timeline('topaz').at(-1) / 676 < 0.01, 'solar farm finished before the baseline');
  const b = timeline('benban'); // built mostly between March 2018 and February 2020
  assert.ok(b[0] < 0.1 * b.at(-1) && b[2] > 0.95 * b.at(-1) && b.at(-1) / 676 > 0.24, b.join());
  const c = timeline('changhua'); // floating solar added in phases
  assert.ok(c.at(-1) / 676 > 0.14 && c[2] < 0.5 * c.at(-1), c.join());
});

test('withRetry retries transient errors only', async () => {
  let n = 0;
  assert.equal(await stac.withRetry(async () => { if (++n < 3) throw Object.assign(new Error('502'), { retryable: true }); return 'ok'; }, 3, 1), 'ok');
  assert.equal(n, 3);
  let m = 0;
  await assert.rejects(stac.withRetry(async () => { m++; throw new Error('400'); }, 3, 1));
  assert.equal(m, 1);
});

test('infrastructure area excludes vegetation classes', () => {
  const n = 3;
  const mk = (v) => ({ ...Object.fromEntries(['blue', 'green', 'red', 'nir', 'swir'].map((k) => [k, Float32Array.from(v.map((x) => x[k]))])), raw0: new Uint8Array(n), scl: new Uint8Array(n).fill(4) });
  const veg = { blue: 0.04, green: 0.08, red: 0.05, nir: 0.35, swir: 0.2 };
  const thin = { blue: 0.05, green: 0.08, red: 0.07, nir: 0.25, swir: 0.15 };
  const dry = { blue: 0.08, green: 0.1, red: 0.12, nir: 0.22, swir: 0.28 };
  const pv = { blue: 0.09, green: 0.09, red: 0.08, nir: 0.11, swir: 0.1 };
  const r = an.compare(mk([veg, veg, dry]), mk([thin, veg, pv]), 100);
  assert.equal(r.classes[0], an.CLASSES.VEG_LOSS);
  assert.ok(Math.abs(r.stats.infraHa - 0.01) < 1e-9, r.stats.infraHa);
});

test('token service failure becomes a clear serviceDown error', async () => {
  let calls = 0;
  const c = new stac.StacClient(async () => { calls++; return { ok: false, status: 502 }; });
  await assert.rejects(c.signHref(stac.PROVIDERS.s1, 'https://acct.blob.core.windows.net/c/y.tif'), (e) => e.code === 'serviceDown');
  assert.equal(calls, 6); // 3 token attempts + 3 sign attempts
  // token endpoint broken but sign endpoint works → signed href is used
  const c2 = new stac.StacClient(async (url) => url.includes('/sign?') ? { ok: true, json: async () => ({ href: 'https://signed' }) } : { ok: false, status: 502 });
  assert.equal(await c2.signHref(stac.PROVIDERS.s1, 'https://acct.blob.core.windows.net/c/y.tif'), 'https://signed');
});

test('confidence rating reflects clouds, season gap and vegetation share', () => {
  assert.equal(an.seasonGapDays('2020-01-10', '2024-01-20'), 10);
  assert.equal(an.seasonGapDays('2021-12-25', '2022-01-05'), 11);
  assert.equal(an.seasonGapDays('2020-01-01', '2020-07-01'), 182);
  const base = { mode: 'optical', before: { date: '2020-02-01' }, after: { date: '2024-02-10' },
    stats: { validPct: 99, pixels: 10000, changedHa: 100, byClassHa: { built: 90, vegGain: 5, vegLoss: 5, water: 0, other: 0 } } };
  assert.deepEqual(an.confidence(base), { level: 'high', reasons: [] });
  const season = an.confidence({ ...base, after: { date: '2024-08-10' } });
  assert.equal(season.level, 'medium');
  assert.ok(season.reasons.includes('season'));
  const bad = an.confidence({ ...base, after: { date: '2024-08-10' }, stats: { ...base.stats, validPct: 50, byClassHa: { built: 10, vegGain: 80, vegLoss: 10, water: 0, other: 0 } } });
  assert.equal(bad.level, 'low');
  assert.deepEqual(bad.reasons, ['lowClear', 'season', 'mostlyVeg']);
  assert.ok(an.confidence({ ...base, mode: 'radar' }).reasons.includes('radarNoise'));
});

test('fleet KPIs, statuses, ordering and capacity estimate', async () => {
  const fl = await import('../js/core/fleet.js');
  const now = Date.parse('2026-12-14T00:00:00Z');
  const mk = (id, name, extra) => normalizeSite({ id, name, bbox: [120, 23, 120.02, 23.02], ...extra });
  const a = mk('a', 'Alpha', { type: 'solar', history: [{ changedPct: 9, infraHa: 30, newPvHa: 20 }], lastCheckedAt: '2026-12-13T00:00:00Z', alert: true });
  const b = mk('b', 'Bravo', { history: [{ changedPct: 1, changedHa: 4 }], lastCheckedAt: '2026-11-01T00:00:00Z' });
  const c = mk('c', 'Charlie', {});
  const d = mk('d', 'Delta', { type: 'grid', history: [{ changedPct: 2, infraHa: 1, newPvHa: 7 }], lastCheckedAt: '2026-12-12T00:00:00Z' });
  const k = fl.fleetKpis([a, b, c, d], now);
  assert.equal(k.count, 4);
  assert.equal(k.checked, 3);
  assert.equal(k.alerts, 1);
  assert.equal(k.due, 2);
  assert.equal(k.infraHa, 35);
  assert.equal(k.newPvHa, 20);
  assert.deepEqual(k.mw, { lo: 8, mid: 11, hi: 14 });
  assert.deepEqual(k.statuses, { a: 'alert', b: 'due', c: 'new', d: 'ok' });
  assert.deepEqual(fl.fleetOrder([d, c, b, a], k).map((s) => s.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(fl.capacityMw(-5), { lo: 0, mid: 0, hi: 0 });
});

test('scene timeline helpers', async () => {
  const sc = await import('../js/core/scenes.js');
  const f = (id, dt, cloud) => ({ id, properties: { datetime: `${dt}T02:00:00Z`, 'eo:cloud_cover': cloud } });
  const list = sc.dedupeScenes([f('a', '2024-03-02', 40), f('b', '2024-03-02', 5), f('c', '2024-01-10', 70), f('d', 'bad', 1)]);
  assert.deepEqual(list.map((s) => [s.date, s.cloud, s.id, s.count]), [['2024-01-10', 70, 'c', 1], ['2024-03-02', 5, 'b', 2]]);
  assert.equal(sc.nearestScene(list, '2024-01-12', 100).date, '2024-01-10');
  assert.equal(sc.nearestScene(list, '2024-01-12', 30).date, '2024-03-02');
  assert.equal(sc.nearestScene(list, '2024-01-12', 1), null);
  assert.equal(sc.datePos('2024-07-01', '2024-01-01', '2025-01-01').toFixed(3), '0.497');
  assert.equal(sc.posDate(0.5, '2024-01-01', '2024-01-03'), '2024-01-02');
  assert.deepEqual(sc.yearTicks('2022-06-01', '2024-12-14'), ['2023-01-01', '2024-01-01']);
});

test('listScenes follows next links and requests small responses', async () => {
  const bodies = [];
  const c = new stac.StacClient(async (url, init) => {
    const b = JSON.parse(init.body); bodies.push(b);
    const page = b.token ? 2 : 1;
    return { ok: true, json: async () => ({ features: [{ id: `p${page}`, properties: { datetime: '2024-01-01T00:00:00Z' } }], links: page === 1 ? [{ rel: 'next', body: { token: 'abc' } }] : [] }) };
  });
  const r = await c.listScenes([0, 0, 1, 1], '2024-01-01', '2024-12-31');
  assert.deepEqual(r.features.map((f) => f.id), ['p1', 'p2']);
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].fields.exclude, ['assets', 'links', 'geometry']);
  assert.equal(bodies[1].token, 'abc');
});

test('fuzzy matcher ranks direct and word-start matches', async () => {
  const fz = await import('../js/core/fuzzy.js');
  assert.ok(fz.fuzzy('flt', 'Go to Fleet'));
  assert.equal(fz.fuzzy('xyz', 'Go to Fleet'), null);
  assert.ok(fz.fuzzy('fleet', 'Go to Fleet').score > fz.fuzzy('flt', 'Go to Fleet').score);
  assert.ok(fz.fuzzy('bh', 'Example: Bhadla Solar Park').score > fz.fuzzy('bh', 'Open site: Ab hill').score);
  assert.deepEqual(fz.fuzzy('', 'anything'), { score: 0, hits: [] });
  assert.equal(fz.highlight('a<b', [1], (c) => c.replace('<', '&lt;')), 'a<mark>&lt;</mark>b');
});

test('activity feed lists newest checks across sites', async () => {
  const fl = await import('../js/core/fleet.js');
  const a = normalizeSite({ id: 'a', name: 'A', bbox: [120, 23, 120.02, 23.02], history: [{ checkedAt: '2026-12-01T00:00:00Z', changedPct: 1 }, { checkedAt: '2026-12-10T00:00:00Z', changedPct: 2 }] });
  const b = normalizeSite({ id: 'b', name: 'B', bbox: [120, 23, 120.02, 23.02], history: [{ checkedAt: '2026-12-05T00:00:00Z', changedPct: 3 }, { changedPct: 9 }] });
  const f = fl.activityFeed([a, b], 2);
  assert.deepEqual(f.map((r) => [r.site.id, r.check.changedPct]), [['a', 2], ['b', 3]]);
  assert.equal(fl.activityFeed([a, b]).length, 3);
});

test('fleet report has a summary table and one section per site', async () => {
  const { fleetReportHtml } = await import('../js/core/report.js');
  const fl = await import('../js/core/fleet.js');
  const a = normalizeSite({ id: 'a', name: 'Alpha <x>', type: 'solar', bbox: [120, 23, 120.02, 23.02], history: [{ before: '2024-01-01', after: '2025-01-01', changedPct: 9, infraHa: 30, newPvHa: 20, checkedAt: '2026-12-01T00:00:00Z', alert: true, thumb: 'data:image/jpeg;base64,AA' }], lastCheckedAt: '2026-12-01T00:00:00Z', alert: true });
  const b = normalizeSite({ id: 'b', name: 'Bravo', type: 'wind', bbox: [120, 23, 120.02, 23.02] });
  const html = fleetReportHtml([a, b], fl.fleetKpis([a, b]), makeT('en'), new Date('2026-12-16T00:00:00Z'));
  assert.equal((html.match(/<section class="site">/g) || []).length, 2);
  assert.ok(html.includes('Alpha &lt;x&gt;'));
  assert.ok(html.includes('≈ 11'));
  assert.ok(html.includes('<img src="data:image/jpeg;base64,AA"'));
  assert.ok(!html.includes('<x>'));
});

test('importer reads CSV with quotes, semicolons and bounds', async () => {
  const { parseSitesFile, guessType } = await import('../js/core/importer.js');
  const r = parseSitesFile('﻿Name,Primary_Fuel,Latitude,Longitude\n"Bhadla, Phase 2",Solar,27.53,71.92\nBad,Wind,,\nGansu,wind,40.2,97.0\n', 'p.csv');
  assert.equal(r.kind, 'csv'); assert.equal(r.sites.length, 2); assert.equal(r.skipped, 1);
  assert.equal(r.sites[0].name, 'Bhadla, Phase 2'); assert.equal(r.sites[0].type, 'solar'); assert.equal(r.sites[1].type, 'wind');
  const b = parseSitesFile('name;west;south;east;north\nX;120;23;120.02;23.02\n', 'b.csv');
  assert.deepEqual(b.sites[0].bbox, [120, 23, 120.02, 23.02]);
  assert.equal(guessType('BESS 100MW'), 'storage'); assert.equal(guessType('Coal'), 'thermal');
  assert.throws(() => parseSitesFile('a,b\n1,2', 'x.csv'));
});

test('importer reads GeoJSON points and polygons and recognises backups', async () => {
  const { parseSitesFile } = await import('../js/core/importer.js');
  const gj = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { Name: 'P', technology: 'pv' }, geometry: { type: 'Point', coordinates: [120.5, 23.5] } },
    { type: 'Feature', properties: { name: 'Poly' }, geometry: { type: 'Polygon', coordinates: [[[120, 23], [120.01, 23], [120.01, 23.01], [120, 23.01], [120, 23]]] } },
    { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[0, 0], [5, 0], [5, 5], [0, 0]]] } },
  ] };
  const r = parseSitesFile(JSON.stringify(gj), 'a.geojson');
  assert.equal(r.sites.length, 2); assert.equal(r.skipped, 1);
  assert.equal(r.sites[0].type, 'solar'); assert.equal(r.sites[1].polygon.length, 4);
  assert.ok(normalizeSite(r.sites[1]).polygon);
  assert.equal(parseSitesFile('{"version":1,"sites":[]}', 'b.json').kind, 'backup');
});

test('importer reads decimal commas and guesses types from whole words', async () => {
  const { parseSitesFile, guessType, num } = await import('../js/core/importer.js');
  const r = parseSitesFile('Name;Type;Latitude;Longitude;Threshold\nZonnepark;PV;52,37;4,89;7,5\n', 'eu.csv');
  assert.equal(r.sites.length, 1); assert.equal(r.skipped, 0);
  const [w, s, e, n] = r.sites[0].bbox;
  assert.ok(Math.abs((s + n) / 2 - 52.37) < 1e-6 && Math.abs((w + e) / 2 - 4.89) < 1e-6);
  assert.equal(r.sites[0].threshold, 7.5); assert.equal(r.sites[0].type, 'solar');
  assert.equal(num('-12,5'), -12.5); assert.equal(num('3.25'), 3.25); assert.ok(Number.isNaN(num('1,2,3')));
  assert.equal(guessType('Amsterdam substation'), 'substation');
  assert.equal(guessType('Las Vegas BESS'), 'storage');
  assert.equal(guessType('Windsor yard'), 'other');
  assert.equal(guessType('Hoover Dam'), 'hydro');
  assert.equal(guessType('Combined-cycle gas'), 'thermal');
  assert.equal(guessType('Soil depot'), 'other');
  assert.equal(guessType('Hornsea wind farm'), 'wind');
  assert.equal(guessType('PV-12'), 'solar');
});

test('importer skips malformed GeoJSON features instead of failing', async () => {
  const { parseSitesFile } = await import('../js/core/importer.js');
  const gj = { type: 'FeatureCollection', features: [
    null,
    { type: 'Feature', properties: { name: 'No coords' }, geometry: { type: 'Point' } },
    { type: 'Feature', properties: { name: 'Bad ring' }, geometry: { type: 'Polygon', coordinates: [[1, 2, 3]] } },
    { type: 'Feature', properties: { name: 'Good' }, geometry: { type: 'Point', coordinates: [120.5, 23.5] } },
  ] };
  const r = parseSitesFile(JSON.stringify(gj), 'x.geojson');
  assert.equal(r.sites.length, 1); assert.equal(r.skipped, 3); assert.equal(r.sites[0].name, 'Good');
  assert.equal(parseSitesFile('{"type":"FeatureCollection","features":{}}', 'y.geojson').sites.length, 0);
});

test('store.addSites skips sites already in the list and saves once', () => {
  let writes = 0;
  const mem = { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { writes++; this.data[k] = v; } };
  const st = new SiteStore(mem);
  const a = { name: 'Alpha', type: 'solar', bbox: [120, 23, 120.02, 23.02] };
  const b = { name: 'Bravo', type: 'wind', bbox: [121, 23, 121.02, 23.02] };
  assert.deepEqual(st.addSites([a, b, { ...a }]), { added: 2, duplicates: 1 });
  assert.equal(writes, 1);
  assert.deepEqual(st.addSites([{ ...a, name: ' alpha ' }, { ...b, mode: 'radar' }]), { added: 1, duplicates: 1 });
  assert.equal(st.sites.length, 3);
  assert.deepEqual(st.addSites([a]), { added: 0, duplicates: 1 });
  assert.equal(writes, 2);
});

test('store trims old history when browser storage is full, and reports it', () => {
  const LIMIT = 40000;
  const mem = { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { if (v.length > LIMIT) throw new Error('QuotaExceededError'); this.data[k] = v; } };
  const st = new SiteStore(mem);
  const issues = [];
  st.onSaveIssue = (k) => issues.push(k);
  const site = st.addSite({ name: 'Big', type: 'solar', bbox: [120, 23, 120.02, 23.02] });
  const s = st.getSite(site.id);
  for (let i = 0; i < 60; i++) s.history.push({ changedPct: i, note: 'x'.repeat(900), thumb: i === 59 ? 'data:image/jpeg;base64,' + 'A'.repeat(200) : undefined });
  assert.equal(st.save(), true);
  assert.deepEqual(issues, ['trimmed']);
  const saved = JSON.parse(mem.data[STORE_KEY]).sites[0].history;
  assert.ok(saved.length < 60 && saved.length >= 1);
  assert.equal(saved.at(-1).changedPct, 59, 'newest check is kept');
  const tiny = { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } };
  const st2 = new SiteStore(tiny); const iss2 = [];
  st2.onSaveIssue = (k) => iss2.push(k);
  st2.state.sites.push(normalizeSite({ name: 'X', bbox: [120, 23, 120.02, 23.02] }));
  assert.equal(st2.save(), false); assert.deepEqual(iss2, ['failed']);
});

test('checkQueue orders due sites (never checked, then oldest) and limits them', async () => {
  const fl = await import('../js/core/fleet.js');
  const now = Date.parse('2026-12-20T00:00:00Z');
  const mk = (id, last) => normalizeSite({ id, name: id, bbox: [120, 23, 120.02, 23.02], lastCheckedAt: last });
  const sites = [mk('recent', '2026-12-19T00:00:00Z'), mk('old', '2026-11-01T00:00:00Z'), mk('never', null), mk('older', '2026-10-01T00:00:00Z')];
  assert.deepEqual(fl.checkQueue(sites, { now }).map((s) => s.id), ['never', 'older', 'old']);
  assert.deepEqual(fl.checkQueue(sites, { now, limit: 2 }).map((s) => s.id), ['never', 'older']);
});

test('runChecks counts results, stops on repeated failures and on abort', async () => {
  const { runChecks } = await import('../js/core/fleet.js');
  const list = ['a', 'b', 'c', 'd', 'e'];
  const ok = await runChecks(list, async (s) => ({ ok: s !== 'b', alert: s === 'c' }));
  assert.deepEqual(ok, { total: 5, done: 4, failed: 1, alerts: 1, left: 0, stopped: null });
  const seen = [];
  const down = await runChecks(list, async (s) => { seen.push(s); if (s === 'a') return { ok: true }; throw new Error('offline'); }, { maxFails: 3 });
  assert.equal(down.stopped, 'failures'); assert.deepEqual(seen, ['a', 'b', 'c', 'd']); assert.equal(down.left, 1);
  const ac = new AbortController(); const prog = [];
  const stopped = await runChecks(list, async (s) => { if (s === 'b') ac.abort(); return { ok: true }; }, { signal: ac.signal, onProgress: (i, n) => prog.push(`${i + 1}/${n}`) });
  assert.equal(stopped.stopped, 'user'); assert.equal(stopped.done, 1); assert.equal(stopped.left, 4);
  assert.deepEqual(prog, ['1/5', '2/5']);
  const lastFails = await runChecks(['x', 'y', 'z'], async () => ({ ok: false }), { maxFails: 3 });
  assert.equal(lastFails.stopped, null); assert.equal(lastFails.failed, 3);
});

test('fleet CSV and GeoJSON exports carry the latest check and import back unchanged', async () => {
  const fl = await import('../js/core/fleet.js');
  const { parseSitesFile } = await import('../js/core/importer.js');
  const a = normalizeSite({ id: 'a', name: 'Bhadla, Phase 2', type: 'solar', bbox: [71.9, 27.5, 71.92, 27.52], threshold: 8, notes: 'tender "B"',
    history: [{ before: '2025-01-05', after: '2026-12-01', changedPct: 4.567, changedHa: 12.345, infraHa: 10, newPvHa: 20, checkedAt: '2026-12-02T00:00:00Z' }], lastCheckedAt: '2026-12-02T00:00:00Z' });
  const b = normalizeSite({ id: 'b', name: 'Hornsea', type: 'wind', mode: 'radar', bbox: [1.7, 53.9, 1.72, 53.92], polygon: [[1.7, 53.9], [1.72, 53.9], [1.71, 53.92]] });
  const kpis = fl.fleetKpis([a, b], Date.parse('2026-12-05T00:00:00Z'));
  const rows = fl.fleetRows([a, b], kpis);
  assert.equal(rows[0].status, 'ok'); assert.equal(rows[1].status, 'new');
  assert.equal(rows[0].changed_pct, 4.57); assert.equal(rows[0].new_pv_ha, 20); assert.equal(rows[0].est_new_mw_low, 8); assert.equal(rows[0].est_new_mw_high, 14);
  assert.equal(rows[0].last_check, '2026-12-02'); assert.equal(rows[1].est_new_mw_low, ''); assert.equal(rows[1].checks, 0);
  const csv = ex.toCsv(rows);
  const back = parseSitesFile('\ufeff' + csv, 'fleet.csv');
  assert.equal(back.sites.length, 2); assert.equal(back.skipped, 0);
  assert.equal(back.sites[0].name, 'Bhadla, Phase 2'); assert.deepEqual(back.sites[0].bbox, a.bbox);
  assert.equal(back.sites[0].threshold, 8); assert.equal(back.sites[0].notes, 'tender "B"');
  assert.equal(back.sites[1].type, 'wind'); assert.equal(back.sites[1].mode, 'radar');
  // re-importing the export into the same fleet adds nothing
  const mem = { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } };
  const st = new SiteStore(mem); st.addSites([a, b]);
  assert.deepEqual(st.addSites(back.sites), { added: 0, duplicates: 2 });
  const gj = fl.fleetGeoJson([a, b], kpis);
  assert.equal(gj.features.length, 2);
  assert.equal(gj.features[0].geometry.coordinates[0].length, 5);
  assert.deepEqual(gj.features[1].geometry.coordinates[0].at(-1), gj.features[1].geometry.coordinates[0][0]);
  assert.equal(gj.features[1].properties.mode, 'radar');
  const gback = parseSitesFile(JSON.stringify(gj), 'fleet.geojson');
  assert.equal(gback.sites.length, 2);
  assert.equal(gback.sites[1].polygon.length, 3); assert.equal(gback.sites[1].mode, 'radar'); assert.equal(gback.sites[0].threshold, 8);
});

test('a dismissed alert does not fire again until change grows by another threshold', () => {
  assert.equal(an.nextAlertPct(5, null), 5);
  assert.equal(an.nextAlertPct(5, 12), 17);
  assert.equal(an.nextAlertPct(5, 0.5), 5.5);
  const stats = (changedPct) => ({ validPct: 90, changedPct });
  assert.equal(an.shouldAlert(stats(12), 5), true);
  assert.equal(an.shouldAlert(stats(14), 5, 40, 12), false);
  assert.equal(an.shouldAlert(stats(17.5), 5, 40, 12), true);
  const st = new SiteStore(new MemStorage());
  const s = st.addSite({ name: 'Farm', type: 'solar', bbox: [120, 23, 120.02, 23.02], threshold: 5 });
  assert.equal(st.getSite(s.id).ackPct, null);
  st.addCheck(s.id, { changedPct: 12, alert: true });
  st.acknowledge(s.id);
  assert.equal(st.getSite(s.id).ackPct, 12);
  assert.equal(new SiteStore(st.storage).getSite(s.id).ackPct, 12, 'kept after reload');
  st.updateSite(s.id, { name: 'Renamed' });
  assert.equal(st.getSite(s.id).ackPct, 12, 'renaming keeps it');
  st.updateSite(s.id, { threshold: 8 });
  assert.equal(st.getSite(s.id).ackPct, null, 'a new threshold starts fresh');
  assert.equal(normalizeSite({ name: 'x', bbox: [120, 23, 120.02, 23.02], ackPct: '' }).ackPct, null);
});

test('check interval setting: 7, 14 or 30 days, used for due sites', async () => {
  const fl = await import('../js/core/fleet.js');
  const { DUE_CHOICES } = await import('../js/core/store.js');
  assert.deepEqual(DUE_CHOICES, [7, 14, 30]);
  assert.equal(new SiteStore(new MemStorage()).settings.dueDays, 7);
  assert.equal(migrate({ settings: { dueDays: 30 } }).settings.dueDays, 30);
  assert.equal(migrate({ settings: { dueDays: 3 } }).settings.dueDays, 7);
  assert.equal(migrate({ settings: { dueDays: '14' } }).settings.dueDays, 14);
  const now = Date.parse('2026-12-20T00:00:00Z');
  const s = normalizeSite({ id: 'x', name: 'x', bbox: [120, 23, 120.02, 23.02], lastCheckedAt: '2026-12-10T00:00:00Z', history: [{ changedPct: 1 }] });
  assert.equal(fl.fleetKpis([s], now, 7).due, 1);
  assert.equal(fl.fleetKpis([s], now, 14).due, 0);
  assert.equal(fl.checkQueue([s], { now, days: 14 }).length, 0);
});

test('fleet filters by status, type and text, and counts statuses', async () => {
  const fl = await import('../js/core/fleet.js');
  const now = Date.parse('2026-12-20T00:00:00Z');
  const mk = (id, o) => normalizeSite({ id, name: id, bbox: [120, 23, 120.02, 23.02], ...o });
  const sites = [
    mk('Alpha PV', { type: 'solar', alert: true, lastCheckedAt: '2026-12-19T00:00:00Z', history: [{ changedPct: 9 }] }),
    mk('Bravo wind', { type: 'wind', lastCheckedAt: '2026-11-01T00:00:00Z', history: [{ changedPct: 1 }] }),
    mk('Charlie', { type: 'solar', notes: 'tender B', lastCheckedAt: '2026-12-18T00:00:00Z', history: [{ changedPct: 1 }] }),
    mk('Delta', { type: 'storage' }),
  ];
  const k = fl.fleetKpis(sites, now, 7);
  assert.deepEqual(fl.statusCounts(sites, k), { all: 4, alert: 1, due: 1, new: 1, ok: 1 });
  const ids = (o) => fl.filterSites(sites, k, o).map((s) => s.id);
  assert.deepEqual(ids({}), ['Alpha PV', 'Bravo wind', 'Charlie', 'Delta']);
  assert.deepEqual(ids({ status: 'alert' }), ['Alpha PV']);
  assert.deepEqual(ids({ status: 'new' }), ['Delta']);
  assert.deepEqual(ids({ type: 'solar' }), ['Alpha PV', 'Charlie']);
  assert.deepEqual(ids({ type: 'solar', status: 'ok' }), ['Charlie']);
  assert.deepEqual(ids({ q: ' TENDER ' }), ['Charlie']);
  assert.deepEqual(ids({ q: 'battery', typeLabel: (t) => ({ storage: 'Battery storage' }[t] || t) }), ['Delta']);
});

test('scene coverage handles scenes that cross the antimeridian', () => {
  const aoi = [179.9, -16.6, 179.98, -16.5];
  assert.equal(stac.coverage({ bbox: [179.5, -17.5, -179.5, -16] }, aoi), 1);
  assert.equal(stac.coverage({ bbox: [179.5, -17.5, -179.5, -16] }, [-179.99, -16.6, -179.9, -16.5]), 1);
  assert.ok(Math.abs(stac.coverage({ bbox: [179.95, -17.5, -179.5, -16] }, aoi) - 0.375) < 1e-9);
  assert.equal(stac.coverage({ bbox: [170, -17.5, 175, -16] }, aoi), 0);
});

test('CSV keeps formula-like text as text, and the importer reads it back', async () => {
  const { parseSitesFile } = await import('../js/core/importer.js');
  assert.equal(ex.csvEscape('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(ex.csvEscape('+1 solar'), "'+1 solar");
  assert.equal(ex.csvEscape('@sum'), "'@sum");
  assert.equal(ex.csvEscape('-cmd'), "'-cmd");
  assert.equal(ex.csvEscape('-12.5'), '-12.5');
  assert.equal(ex.csvEscape(-12.5), '-12.5');
  assert.equal(ex.csvEscape('Bhadla'), 'Bhadla');
  const csv = ex.toCsv([{ name: '=1+1 farm', latitude: 23.5, longitude: 120.5 }]);
  assert.ok(csv.includes("'=1+1 farm"));
  assert.equal(parseSitesFile(csv, 'f.csv').sites[0].name, '=1+1 farm');
});

test('history chart points carry date and value tooltips', async () => {
  const { historySvg } = await import('../js/core/report.js');
  const svg = historySvg([{ changedPct: 2.345, after: '2026-11-01' }, { changedPct: 7, after: '2026-12-01', alert: true }], 5);
  assert.ok(svg.includes('<title>2026-11-01: 2.3%</title>'), svg);
  assert.ok(svg.includes('<title>2026-12-01: 7.0%</title>'));
});

test('portfolio: baseline fallback, sorting and clustering', async () => {
  const P = await import('../js/core/portfolio.js');
  assert.equal(P.defaultBaseline('2028-02-29'), '2027-02-28');
  assert.equal(P.defaultBaseline('2026-12-22'), '2025-12-22');
  assert.equal(P.baselineFor({ baselineDate: null, history: [] }, '2026-12-22'), '2025-12-22');
  assert.equal(P.baselineFor({ baselineDate: null, history: [{ before: '2024-01-01' }] }, '2026-12-22'), '2024-01-01');
  const bbox = [120, 23, 120.02, 23.02];
  const s = [normalizeSite({ id: '1', name: 'Site 10', bbox }), normalizeSite({ id: '2', name: 'Site 9', bbox, history: [{ changedPct: 8, infraHa: 3 }] })];
  assert.deepEqual(P.sortSites(s, 'name').map((x) => x.id), ['2', '1']);
  assert.deepEqual(P.sortSites(s, 'infra').map((x) => x.id), ['2', '1']);
  assert.deepEqual(P.sortSites(s).map((x) => x.id), ['1', '2']);
  const c = P.clusterPoints([{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 200, y: 0 }, { x: -20, y: -20 }], 34);
  assert.deepEqual(c.map((x) => x.items.length), [3, 1]);
  assert.equal(P.worstStatus(['ok', 'due', 'alert']), 'alert');
});

test('importer keeps a baseline column, including our own CSV export', async () => {
  const { parseSitesFile } = await import('../js/core/importer.js');
  assert.equal(parseSitesFile('name,lat,lon,baseline_date\nA,23,120,2024-05-01\n', 'a.csv').sites[0].baselineDate, '2024-05-01');
});

test('construction timeline: only ground that stays built counts, dated by when it began', async () => {
  const B = await import('../js/core/build.js');
  const dates = B.timelineDates('2024-01-01', '2025-12-31');
  assert.equal(dates.length, 10); assert.equal(dates.at(-1), '2025-12-31');
  assert.deepEqual(B.timelineDates('2025-11-01', '2025-12-31'), []);
  // one row of 12 pixels per case, 6 scenes: built at date 2 | seasonal field | turned to water | only in the newest
  const soil = [0.12, 0.2, 0.26, 0.34], crop = [0.07, 0.04, 0.4, 0.2], panel = [0.08, 0.1, 0.12, 0.2], water = [0.06, 0.04, 0.02, 0.01];
  const at = (row, k) => [k >= 2 ? panel : soil, k % 2 ? crop : soil, k >= 3 ? water : soil, k >= 5 ? panel : soil, soil, soil, soil, soil, soil][Math.floor(row / 2)];
  const W = 12, H = 18, scenes = Array.from({ length: 6 }, (_, k) => { const s = { valid: new Uint8Array(W * H).fill(1) }; ['green', 'red', 'nir', 'swir'].forEach((b, j) => { s[b] = Float32Array.from({ length: W * H }, (_, i) => at(Math.floor(i / W), k)[j]); }); return s; });
  scenes[3].valid.fill(0, 0, 6); // a cloud over some of the built pixels
  const on = B.detectBuilt(scenes, W, H);
  assert.deepEqual([0, 2, 4, 6, 8].map((r) => on[r * W + 5]), [2, 0, 0, 5, 0]);
  const c = B.buildCurve(on, dates.slice(0, 5), 1);
  assert.deepEqual(c.ha, [0, 24, 24, 24, 24]); assert.equal(c.pendingHa, 24);
});

test('construction timeline: reading, packing, validation and chart', async () => {
  const B = await import('../js/core/build.js');
  const mk = (ha, pendingHa = 0) => ({ baseline: '2024-01-01', dates: ['2024-04-01', '2024-07-01', '2024-10-01', '2025-01-01', '2025-04-01', '2025-07-01'], ha, pendingHa, areaHa: 400 });
  const up = B.describeBuild(mk([0, 5, 20, 40, 60, 60], 8));
  assert.equal(up.state, 'growing'); assert.equal(up.startFrom, '2024-07-01'); assert.equal(up.startTo, '2024-10-01');
  assert.ok(up.recent > 5 && up.recent < 8, up.recent);
  const lv = B.describeBuild(mk([10, 40, 60, 60, 60, 60])); assert.equal(lv.state, 'level'); assert.equal(lv.levelAt, '2024-10-01');
  assert.equal(B.describeBuild(mk([0, 0, 0.2, 0.3, 0.3, 0.3])).state, 'none');
  assert.equal(B.describeBuild({ dates: ['a'] }).state, 'few');
  const m = Uint8Array.from({ length: 900 }, (_, i) => (i % 97 < 40 ? (i % 11) : 0));
  assert.deepEqual([...B.unpackMap(B.packMap(m), 900)], [...m]);
  assert.equal(B.shrinkMap(m, 30, 30, 10).map.length, 100);
  assert.ok(B.normalizeBuild({ ...mk([0, 1, 2, 3, 4, 4]), w: 30, h: 30, map: B.packMap(m) }).map);
  assert.equal(B.normalizeBuild({ ...mk([0, 1, 2, 3, 4, 4]), w: 30, h: 30, map: '"><img>' }).map, '');
  assert.equal(B.normalizeBuild({ ...mk([0, 1]) }), null);
  assert.equal((B.buildSvg(mk([0, 5, 20, 40, 60, 60], 8)).match(/<circle/g) || []).length, 6);
  assert.equal(B.onsetRgba(Uint8Array.from([0, 1, 3]), 3, 2)[11], 0);
  for (const l of ['en', 'zh', 'ja', 'es']) assert.ok(!/\{|bd[A-Z]/.test(B.buildText(mk([0, 5, 20, 40, 60, 60], 8), makeT(l), (v, d) => v.toFixed(d), true)));
});

test('checks made with the old optical method are due again; radar checks are not', async () => {
  const { SiteStore, METHOD, dueSites } = await import('../js/core/store.js');
  const now = new Date().toISOString(), bbox = [120, 23, 120.02, 23.02];
  const mem = { v: JSON.stringify({ sites: [{ id: 'a', name: 'a', bbox, ackPct: 60, lastCheckedAt: now, history: [{ changedPct: 62 }] }, { id: 'b', name: 'b', bbox, mode: 'radar', lastCheckedAt: now, history: [{ changedPct: 9 }] }, { id: 'c', name: 'c', bbox, lastCheckedAt: now, history: [{ changedPct: 9, builtPct: 1, v: METHOD }] }] }), getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
  const st = new SiteStore(mem);
  assert.deepEqual(dueSites(st.sites).map((s) => s.id), ['a']);
  st.addCheck('a', { changedPct: 50, builtPct: 2, v: METHOD, alert: false });
  assert.equal(st.getSite('a').ackPct, null); assert.equal(dueSites(new SiteStore(mem).sites).length, 0);
  assert.equal(an.shouldAlert({ validPct: 90, changedPct: 60, infraPct: 1 }, 5), false, 'a green season is not an alert');
});

test('construction timeline: extra dates go inside the interval where building began', async () => {
  const B = await import('../js/core/build.js');
  const b = { baseline: '2024-01-01', dates: ['2024-07-01', '2025-01-01', '2025-07-01', '2026-01-01', '2026-07-01'], ha: [0, 40, 60, 60, 60], pendingHa: 0, areaHa: 400 };
  const d = B.startDates(b);
  assert.equal(d.length, 3); assert.ok(d[0] > '2024-07-01' && d[2] < '2025-01-01' && d[0] < d[1] && d[1] < d[2]);
  assert.deepEqual(B.startDates({ ...b, ha: [0, 0, 0, 0, 0] }), []);
  assert.deepEqual(B.startDates({ ...b, dates: ['2024-02-01', '2024-03-01', '2024-04-01', '2024-05-01', '2024-06-01'] }), []);
});

test('radar passes are averaged in linear power, ignoring gaps', () => {
  const m = an.meanRadar([{ width: 2, height: 1, vv: Float32Array.from([1, 0]), vh: Float32Array.from([0, 0]) }, { width: 2, height: 1, vv: Float32Array.from([3, 4]), vh: Float32Array.from([2, 0]) }]);
  assert.deepEqual([...m.vv], [2, 4]); assert.deepEqual([...m.vh], [2, 0]);
});

test('real pixels: a second photo removes most false building and keeps the real', () => {
  const run = (site, k, confirm) => { const d = Object.keys(real[site]), S = (j) => realScene(real[site][d[j]]); return an.compare(S(0), S(k), 1e4, an.DEFAULT_THRESHOLDS, confirm ? { confirm: S(k - 1) } : {}).stats; };
  let one = 0, two = 0;
  for (const site of ['iowa', 'topaz']) for (let k = 2; k < Object.keys(real[site]).length; k++) { one += run(site, k, false).infraPct; two += run(site, k, true).infraPct; }
  assert.ok(two < 0.5 * one, `${two} vs ${one}`);
  const a = run('benban', 5, false), b = run('benban', 5, true);
  assert.ok(b.infraPct > 0.95 * a.infraPct && b.confirmed && !a.confirmed);
  assert.ok(Math.abs(b.byClassHa.built + b.byClassHa.maybe - a.byClassHa.built) < 1e-6);
});

test('focused overlay keeps new building solid and quiets the rest', async () => {
  const an = await import('../js/core/analysis.js');
  const C = an.CLASSES, a = (cls, f) => [...an.classOverlay(new Uint8Array(cls), 200, f)].filter((_, i) => i % 4 === 3);
  assert.deepEqual(a([C.BUILT, C.VEG_LOSS ?? 2, 0], true), [200, 64, 0]);
  assert.deepEqual(a([C.VEG_LOSS ?? 2, 0], true), [200, 0], 'nothing built: full strength');
  assert.deepEqual(a([C.BUILT, 2], false), [200, 200]);
});

test('a dropped connection is retried, and an unreadable cloud mask is never treated as clear sky', async () => {
  const { RasterReader } = await import('../js/core/raster.js');
  const provider = { id: 'x', bands: { blue: 'blue', green: 'green', red: 'red', nir: 'nir', swir: 'swir', scl: 'scl' } };
  const grid = { width: 2, height: 1, projBbox: [0, 0, 20, 10], pixelM: 10 };
  const item = { properties: {}, assets: Object.fromEntries(Object.keys(provider.bands).map((k) => [k, { href: k }])) };
  const make = (failures) => {
    const left = { ...failures }, tries = {};
    const image = (k) => ({ getOrigin: () => [0, 10], getResolution: () => [10, -10], getWidth: () => 2, getHeight: () => 1,
      readRasters: async () => { tries[k] = (tries[k] || 0) + 1; if (left[k]-- > 0) throw new TypeError('Failed to fetch'); return [k === 'scl' ? [9, 4] : [1000, 1000]]; } });
    const r = new RasterReader({ retryMs: 1, GeoTIFF: { fromUrl: async (k) => ({ getImage: async () => image(k), getImageCount: async () => 1 }) } });
    return { r, tries };
  };
  const ok = make({ scl: 2, red: 1 }), s = await ok.r.readScene(provider, item, grid);
  assert.deepEqual([...s.scl], [9, 4]); assert.equal(ok.tries.scl, 3); assert.equal(ok.tries.red, 2);
  await assert.rejects(make({ scl: 9 }).r.readScene(provider, item, grid), /Failed to fetch/);
  const { scl, ...rest } = item.assets;
  assert.equal((await make({}).r.readScene(provider, { ...item, assets: rest }, grid)).scl, null, 'a scene without a mask still works');
});

test('search results become separate, readable places', async () => {
  const { distinctPlaces } = await import('../js/core/geo.js');
  const r = distinctPlaces([
    { lat: '23.110', lon: '120.275', display_name: '台積電14廠, 南科三路, 新市區, 臺南市, 74144, 臺灣' },
    { lat: '23.111', lon: '120.276', display_name: '台積電14廠 P7, 南科三路, 新市區, 臺南市, 74144, 臺灣' },
    { lat: '23.120', lon: '120.262', display_name: '台積電18廠, 北園二路, 善化區, 臺南市, 74144, 臺灣' }, { lat: 'x', lon: '1' }]);
  assert.deepEqual(r.map((p) => p.label), ['台積電14廠, 新市區, 臺南市', '台積電18廠, 善化區, 臺南市']);
  assert.deepEqual(distinctPlaces([]), []);
});

test('suggestions drop repeats and names that do not match', async () => {
  const { rankSuggestions } = await import('../js/core/geo.js');
  const f = (name, city, lon, lat) => ({ properties: { name, city, country: '臺灣' }, geometry: { coordinates: [lon, lat] } });
  const r = rankSuggestions([f('臺北車站', '臺北市', 121.517, 25.047), f('台北車站', '臺北市', 121.516, 25.048), f('臺中車站', '臺中市', 120.686, 24.137), f('台中車站', '臺中市', 120.687, 24.136)], '台中車站');
  assert.deepEqual(r.map((x) => x.name), ['臺中車站']);
  assert.equal(rankSuggestions([f('台積電', '臺南市', 120.27, 23.11)], '台積電 台南').length, 1);
  assert.deepEqual(rankSuggestions([f('New Taichung', 'X', 1, 1), f('Taichung', 'Y', 2, 2)], 'taich').map((x) => x.name), ['Taichung', 'New Taichung']);
  assert.equal(rankSuggestions([{ properties: {} }], 'abc').length, 0);
});

test('lone built pixels wait for confirmation; real patches stay, and rows do not wrap', async () => {
  const { smallPatches } = await import('../js/core/analysis.js');
  const m = [1,1,0,0,0,1,
             1,1,0,0,0,0,
             0,0,1,0,0,0,
             0,0,0,0,0,0];
  assert.deepEqual(smallPatches(Uint8Array.from(m), 6, 1, 5), [5]);
  assert.deepEqual(smallPatches(Uint8Array.from(m), 6, 1, 6).sort((a, b) => a - b), [0, 1, 5, 6, 7, 14]);
  assert.deepEqual(smallPatches(Uint8Array.from(m), 6, 1, 1), []);
});

test('cloud edges are treated as cloud, bright roofs are not', async () => {
  const { bufferClouds } = await import('../js/core/analysis.js');
  const w = 40, s = new Uint8Array(w * w).fill(4);
  for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) s[y * w + x] = 9; // 1 ha of cloud
  s[35 * w + 35] = 8; // one bright roof
  const o = bufferClouds(s, w, w, 10);
  assert.equal(o[15 * w + 5], 9); assert.equal(o[15 * w + 4], 4); assert.equal(o[15 * w + 24], 9); assert.equal(o[15 * w + 25], 4);
  assert.equal(o[5 * w + 15], 9); assert.equal(o[24 * w + 15], 9); assert.equal(o[25 * w + 15], 4);
  assert.equal(o[35 * w + 34], 4, 'a roof does not spread');
});

test('the clearest date wins over the nearest, and the search widens when all are cloudy', async () => {
  const { Pipeline } = await import('../js/core/pipeline.js');
  const item = (id, clear) => ({ id, clear, properties: { datetime: '2024-01-01T00:00:00Z', 'proj:epsg': 32651 }, assets: {} });
  const run = async (near, far = []) => {
    const read = [], base = { width: 2, height: 1, raw0: new Uint8Array(2), ...Object.fromEntries(['blue', 'green', 'red', 'nir', 'swir'].map((k) => [k, Float32Array.from([0.1, 0.1])])) };
    const provider = { id: 'earthsearch', name: 'x', bands: {}, cloudProp: 'c' };
    const st = { signHref: async (p, h) => h, search: async (b, w, m, d) => {
      const [f, t] = w.split('/').map((x) => Date.parse(x)), wide = (t - f) / 864e5 > 90;
      return { provider, items: d.startsWith('2024') ? (wide ? [...near, ...far] : near) : [item('after', 100)] };
    } };
    const rd = { gridFor: () => ({ projBbox: [0, 0, 20, 10], width: 2, height: 1, pixelM: 10 }), readClear: async (p, it) => it.clear, readScene: async (p, it) => { read.push(it.id); return { ...base, scl: Uint8Array.from([4, 4]) }; } };
    const r = await new Pipeline({ stac: st, reader: rd }).analyze({ confirm: false, bbox: [0, 0, 1, 1], beforeDate: '2024-01-01', afterDate: '2025-01-01' });
    return r.before.id;
  };
  assert.equal(await run([item('hazy', 72), item('clear', 99)]), 'clear');
  assert.equal(await run([item('near', 98), item('later', 100)]), 'near', 'equally clear: nearest date');
  assert.equal(await run([item('a', 40), item('b', 60)], [item('far', 99)]), 'far');
  assert.equal(await run([item('a', 40), item('b', 60)], [item('far', 62)]), 'b', 'not worth moving for');
});

test('a patch that is not new compared with the older photo is other change', () => {
  const n = 100, mk = (v) => ({ raw0: new Uint8Array(n), scl: new Uint8Array(n).fill(5), blue: new Float32Array(n).fill(0.1), green: new Float32Array(n).fill(v[0]), red: new Float32Array(n).fill(v[1]), nir: new Float32Array(n).fill(v[2]), swir: new Float32Array(n).fill(v[3]) });
  const field = [0.08, 0.06, 0.35, 0.18], roof = [0.3, 0.32, 0.34, 0.4];
  const paint = (b) => { for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) ['green', 'red', 'nir', 'swir'].forEach((k, j) => { b[k][y * 10 + x] = roof[j]; }); return b; };
  const T = an.DEFAULT_THRESHOLDS, go = (o) => an.compare(mk(field), paint(mk(field)), 100, T, { width: 10, ...o }).stats.byClassHa;
  assert.equal(go({}).built, 0.16);
  assert.equal(go({ earlier: mk(field) }).built, 0.16);
  const gone = go({ earlier: paint(mk(field)) }); assert.equal(gone.built, 0); assert.equal(gone.other, 0.16);
});

test('reading ahead keeps order, limits how many run, and reports a failure in its own turn', async () => {
  const { readAhead } = await import('../js/core/pipeline.js');
  let run = 0, max = 0; const out = [];
  const next = readAhead([5, 1, 3, 2, 4], async (v) => { run++; max = Math.max(max, run); await new Promise((r) => setTimeout(r, v * 3)); run--; if (v === 3) throw new Error('x'); return v; }, () => 3);
  for (let i = 0; i < 5; i++) out.push(await next(i).catch((e) => e.message));
  assert.deepEqual(out, [5, 1, 'x', 2, 4]); assert.equal(max, 3);
});

test('the video story: pictures in order, a fade between them, a pause at the end', async () => {
  const { clipMoment, clipType } = await import('../js/core/clip.js');
  assert.deepEqual([0, 0.8, 1.6].map((s) => clipMoment(s, 3).k), [0, 1, 2]);
  assert.equal(clipMoment(0, 3).fade, 1); assert.ok(clipMoment(0.8, 3).fade < 0.5); assert.equal(clipMoment(2, 3).fade, 1);
  assert.equal(clipMoment(3, 3).done, false); assert.equal(clipMoment(4.3, 3).done, true); assert.equal(clipMoment(4.3, 3).k, 2); assert.equal(clipMoment(4, 3).past, 1); assert.equal(clipMoment(0.1, 3).past, 0);
  assert.equal(clipType(undefined), '');
});

test('stories: files exist, dates are in the same season, names in every language used', async () => {
  const { STORIES } = await import('../js/stories.js'), fs = await import('node:fs');
  for (const s of STORIES) {
    for (const x of ['mp4', 'jpg']) assert.ok(fs.statSync(new URL(`../stories/${s.id}.${x}`, import.meta.url)).size > 5000);
    const day = (d) => (Date.parse(d) - Date.parse(`${d.slice(0, 4)}-01-01`)) / 864e5, gap = Math.abs(day(s.from) - day(s.to));
    assert.ok(Math.min(gap, 365 - gap) <= 30, s.id); assert.ok(s.name && s.zh && s.ja && s.from < s.to);
  }
});

test('a large patch is confirmed as a whole; small and mostly unconfirmed ones are not', () => {
  const w = 40, n = w * w, mk = (v) => ({ raw0: new Uint8Array(n), scl: new Uint8Array(n).fill(5), ...Object.fromEntries(['blue', 'green', 'red', 'nir', 'swir'].map((k, j) => [k, new Float32Array(n).fill(v[j])])) });
  const field = [0.05, 0.08, 0.06, 0.35, 0.18], roof = [0.28, 0.3, 0.32, 0.34, 0.4];
  const paint = (size, skip = () => false) => { const b = mk(field); for (let y = 2; y < 2 + size; y++) for (let x = 2; x < 2 + size; x++) if (!skip(x, y)) ['blue', 'green', 'red', 'nir', 'swir'].forEach((k, j) => { b[k][y * w + x] = roof[j]; }); return b; };
  const go = (size, skip) => an.compare(mk(field), paint(size), 100, an.DEFAULT_THRESHOLDS, { width: w, confirm: paint(size, skip) }).stats.byClassHa;
  const few = (x, y) => (x + y) % 5 === 0, most = (x, y) => (x + y) % 5 !== 0;
  assert.equal(go(12, few).built, 1.44); assert.equal(go(12, few).maybe, 0);
  assert.ok(go(12, most).built < 0.5);
  assert.ok(go(6, few).maybe > 0, 'under one hectare each pixel stands alone');
});
