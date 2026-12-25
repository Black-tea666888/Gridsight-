import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as E from '../js/energy/data.js';
import { TEXT } from '../js/energy/text.js';

const file = (n) => { const b = gunzipSync(readFileSync(new URL(`../data/${n}`, import.meta.url))); return new Uint8Array(b.buffer, b.byteOffset, b.length); };
const meta = JSON.parse(readFileSync(new URL('../data/meta.json', import.meta.url)));
const inBox = (d, w, s, e, n) => { let k = 0; for (let i = 0; i < d.n; i++) { const lo = E.lonOf(d.x[i]), la = E.latOf(d.y[i]); if (lo > w && lo < e && la > s && la < n) k++; } return k; };

test('packed points unpack to the published totals, in the right places', () => {
  const s = E.decodePoints(file('solar.bin'), true), w = E.decodePoints(file('onshore.bin'), false), o = E.decodePoints(file('offshore.bin'), false);
  assert.equal(s.n, 86340); assert.equal(w.n, 374478); assert.equal(o.n, 15100);
  for (const d of [s, w, o]) for (let i = 0; i < d.n; i += 97) { assert.ok(d.x[i] >= 0 && d.x[i] < E.GRID && d.y[i] > 0 && d.y[i] < E.GRID); assert.ok(d.q[i] <= 29); assert.ok(d.c[i] < meta.countries.length); }
  assert.ok(inBox(o, 119.8, 23.4, 121, 25.2) > 200, 'Taiwan Strait wind farms');
  assert.ok(inBox(s, 32.6, 24.3, 32.8, 24.6) > 0, 'Benban solar park');
  let area = 0; for (const v of s.s) area += E.hectares(v); assert.ok(area > 1.3e6 && area < 1.6e6, String(area));
  const tw = meta.countries.indexOf('TW'); let n = 0; for (const c of s.c) if (c === tw) n++; assert.equal(n, 361);
});

test('roof tiles add up to the total and sit inside their tile', () => {
  let n = 0; for (const k of meta.roofTiles) n += file(`roof/${k}.bin`).length / 4;
  assert.equal(n, meta.roofs); assert.ok(n > 1.2e6);
  const [x, y] = meta.roofTiles[500].split('-').map(Number), d = E.decodeTile(file(`roof/${meta.roofTiles[500]}.bin`), x, y, 8), u = E.GRID / 256;
  for (let i = 0; i < d.n; i++) assert.ok(d.x[i] >= x * u && d.x[i] < (x + 1) * u && d.y[i] >= y * u && d.y[i] < (y + 1) * u);
  assert.equal(readdirSync(new URL('../data/panels', import.meta.url)).length, meta.panelTiles.length);
});

test('panel outlines enclose the area the point file gives for a known site', () => {
  const lon = 32.72, lat = 24.44, tx = Math.floor(E.xOf(lon) / E.GRID * 128), ty = Math.floor(E.yOf(lat) / E.GRID * 128), p = E.decodePanels(file(`panels/${tx}-${ty}.bin`), tx, ty);
  assert.ok(p.n > 100); let near = 0; for (let i = 0; i < p.n; i++) if (Math.abs(E.lonOf(p.p[i * 2]) - lon) < 0.08 && Math.abs(E.latOf(p.p[i * 2 + 1]) - lat) < 0.08) near++; assert.ok(near > 20);
});

test('distance, quarters and position helpers', () => {
  assert.ok(Math.abs(E.lonOf(E.xOf(120.5)) - 120.5) < 1e-6 && Math.abs(E.latOf(E.yOf(-33.2)) + 33.2) < 1e-6);
  assert.deepEqual(E.quarter(0), { year: 2017, part: 4 }); assert.deepEqual(E.quarter(1), { year: 2018, part: 1 }); assert.deepEqual(E.quarter(26), { year: 2024, part: 2 });
  const d = { n: 2, x: [E.xOf(120), E.xOf(120.1)], y: [E.yOf(24), E.yOf(24)], q: [0, 9] }, r = E.nearby(d, 120, 24, 11);
  assert.equal(r.n, 2); assert.equal(r.at, 0); assert.equal(E.nearby(d, 120, 24, 9).n, 1); assert.equal(E.nearby(d, 120.1, 24, 5, 3).n, 0);
});

test('every language has every text', () => { for (const l of ['zh', 'ja', 'es']) assert.deepEqual(Object.keys(TEXT[l]).sort(), Object.keys(TEXT.en).sort(), l); });

test('stripes keep every point and a close view misses none', async () => {
  const { stripes, span } = await import('../js/energy/glow.js');
  const n = 20000, x = Uint32Array.from({ length: n }, (_, i) => (i * 7919 * 104729) % 2 ** 24), { order, starts } = stripes(x, n);
  assert.equal(new Set(order).size, n); assert.equal(starts.at(-1), n);
  for (const [a, b] of [[0, 2 ** 24], [5e6, 5.1e6], [8000000, 8000100], [-1e6, 1e5], [1.67e7, 1.7e7]]) {
    const [f, e] = span(starts, a, b), drawn = new Set(order.slice(f, e));
    for (let i = 0; i < n; i++) if (x[i] >= a && x[i] <= b) assert.ok(drawn.has(i));
  }
  const [f, e] = span(starts, 8000000, 8000100); assert.ok(e - f < n / 500);
});

test('country totals build up and add to the whole', () => {
  const r = E.totals({ n: 4, c: [0, 0, 1, 2], q: [0, 3, 2, 9], s: null }, ['TW', 'JP', ''], 5);
  assert.deepEqual([...r.get('TW')], [1, 1, 1, 2, 2, 2]); assert.deepEqual([...r.get('JP')], [0, 0, 1, 1, 1, 1]); assert.equal(r.size, 2);
});

test('power plants, chip plants and data centres are complete rows in the right places', () => {
  const read = (n) => JSON.parse(readFileSync(new URL(`../data/${n}`, import.meta.url))), rows = read('plants.json'), tech = read('tech.json'), names = [...meta.countries];
  for (const r of rows) assert.ok(r.length === 10 && Math.abs(r[0]) < 85 && Math.abs(r[1]) <= 180 && r[2] >= 0 && r[3] >= 0 && r[3] < 8 && (r[4].length === 2 || !r[4]) && r[9] <= 2, JSON.stringify(r));
  const p = E.plantSet(rows, names); assert.equal(p.n, rows.length); assert.ok(p.q.every((q) => q <= 29)); assert.equal(names[p.c[0]], rows[0][4]);
  const three = rows.find((r) => r[8].startsWith('核三')); assert.equal(three[9], 1); assert.ok(rows.length > 35000 && rows.filter((r) => !r[4]).length < 40);
  const f = E.fabSet(tech.fabs, names); assert.equal(f.cum[29], 323); assert.ok(tech.fabs.every((c) => c.zh && c.list.every((x) => x.length === 9 && x[4] >= 0 && x[5] >= 0)));
  assert.ok(tech.fabs.filter((c) => c.cc === 'TW').every((c) => c.lat > 21.8 && c.lat < 25.4 && c.lon > 119.9 && c.lon < 122.1));
  for (const w of ['鴻海', '群創', '友達', '聯發科', '廣達', '欣興']) assert.ok(tech.more.some((m) => m[2].includes(w) && m[5] === 'TW'), w);
  for (const [w, cc] of [['京東方', 'CN'], ['寧德時代', 'CN'], ['삼성SDI', 'KR'], ['LG디스플레이', 'KR']]) assert.ok(tech.more.some((m) => m[2].includes(w) && m[5] === cc), w);
  assert.ok(!rows.some((r) => r[8].includes('髮電')) && !tech.more.some((m) => /食品|飼料|印刷|金礦|羽絨/.test(m[2])));
  assert.ok(E.centreSet(tech.dc, names).n > 4000); assert.ok(E.factorySet(tech.more, names).n > 1000); assert.ok(tech.more.every((m) => m[2] && m[4] >= 0 && m[4] <= 5 && !/pita|北京东方|遊戲|水煎包|大學|停車/i.test(m[2])));
});
