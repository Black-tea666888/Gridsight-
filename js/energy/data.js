// Loads the packed point files made by tools/build_energy.py. Positions are web-mercator integers, 2^24 across the world.
export const GRID = 2 ** 24;

export async function unpack(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const buf = await res.arrayBuffer(), head = new Uint8Array(buf, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return new Uint8Array(buf); // the server already unpacked it
  return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/** Columns back to points: zigzag deltas in four byte planes per axis, then quarter, country and (optionally) size. */
export function decodePoints(raw, sized) {
  const n = raw.length / (sized ? 11 : 10), x = new Float32Array(n), y = new Float32Array(n);
  for (const [a, off] of [[x, 0], [y, 4 * n]]) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const z = (raw[off + i] | raw[off + n + i] << 8 | raw[off + 2 * n + i] << 16 | raw[off + 3 * n + i] << 24) >>> 0;
      v += z & 1 ? -((z + 1) / 2) : z / 2;
      a[i] = v;
    }
  }
  const at = (k) => raw.subarray(k * n, (k + 1) * n);
  return { n, x, y, q: at(8), c: at(9), s: sized ? at(10) : null };
}

/** Rooftop files: u16 pairs inside one tile of the given zoom. */
export function decodeTile(raw, tx, ty, zoom) {
  const n = raw.length / 4, unit = GRID / 2 ** zoom, x = new Float32Array(n), y = new Float32Array(n);
  const u = (k) => raw[k] | raw[n * 2 + k] << 8; // low bytes of x then y, then the high bytes
  for (let i = 0; i < n; i++) { x[i] = (tx + (u(i) + 0.5) / 65536) * unit; y[i] = (ty + (u(n + i) + 0.5) / 65536) * unit; }
  return { n, x, y };
}

/** Panel outlines of one z7 tile as line segments: x0,y0,x1,y1 … plus the quarter of every vertex. */
export function decodePanels(raw, tx, ty) {
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), n = v.getUint32(0, true), unit = GRID / 128;
  let total = 0; const len = [];
  for (let i = 0; i < n; i++) { len.push(v.getUint16(4 + i * 2, true)); total += len[i]; }
  const q0 = 4 + n * 2, X = q0 + n, Y = X + total * 2;
  const xs = (i) => (tx + (v.getUint16(X + i * 2, true) - 16384) / 32768) * unit, ys = (i) => (ty + (v.getUint16(Y + i * 2, true) - 16384) / 32768) * unit;
  const p = new Float32Array(total * 4), q = new Float32Array(total * 2);
  let k = 0, s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < len[i]; j++) {
      const a = s + j, b = s + (j + 1) % len[i];
      p[k * 4] = xs(a); p[k * 4 + 1] = ys(a); p[k * 4 + 2] = xs(b); p[k * 4 + 3] = ys(b); q[k * 2] = q[k * 2 + 1] = raw[q0 + i]; k++;
    }
    s += len[i];
  }
  return { n: total * 2, p, q };
}

export const loadPoints = async (name) => decodePoints(await unpack(`data/${name}.bin`), name === 'solar');
export const loadRoofGrid = async () => decodeRoofGrid(await unpack('data/roof.bin'));
export const loadRoofTile = async (tx, ty) => decodeTile(await unpack(`data/roof/${tx}-${ty}.bin`), tx, ty, 8);
export const loadPanels = async (tx, ty) => decodePanels(await unpack(`data/panels/${tx}-${ty}.bin`), tx, ty);

/** Rooftop counts on a 4096-cell world grid, for the wide view: cell x, cell y (u16 planes) and a count (u8, log scale). */
export function decodeRoofGrid(raw) {
  const n = raw.length / 5, x = new Float32Array(n), y = new Float32Array(n), unit = GRID / 4096;
  // Scattered a little inside each cell (always the same way), or the grid would show as a pattern.
  const h = (v) => { const s = Math.sin(v * 12.9898) * 43758.5453; return s - Math.floor(s); };
  for (let i = 0; i < n; i++) { x[i] = ((raw[i] | raw[n + i] << 8) + h(i + 1)) * unit; y[i] = ((raw[2 * n + i] | raw[3 * n + i] << 8) + h(i + 7.3)) * unit; }
  return { n, x, y, s: raw.subarray(4 * n) };
}

const year = (y) => (y < 2018 ? 0 : Math.min(29, (y - 2018) * 4 + 2)); // the middle of the year, as only the year is known
const index = (countries, cc) => { let i = countries.indexOf(cc); if (i < 0) i = countries.push(cc) - 1; return i; };
/** Lists of [lat, lon, …] to the same columns the packed files have. */
function columns(rows, countries, cc, weight, when) {
  const n = rows.length, d = { n, x: new Float32Array(n), y: new Float32Array(n), q: new Uint8Array(n), c: new Uint16Array(n), s: new Uint8Array(n), w: new Float32Array(n), info: rows };
  rows.forEach((r, i) => { d.x[i] = xOf(r[1]); d.y[i] = yOf(r[0]); d.c[i] = index(countries, cc(r)); d.w[i] = weight(r); d.s[i] = Math.min(200, Math.max(1, Math.round(Math.log2(1 + d.w[i]) * 11))); d.q[i] = when(r); });
  return d;
}
/** Plant rows: lat, lon, MW (0 = unknown), fuel group, country, year, local name, English name, Chinese name, state (1 closed, 2 only in the list of 2021). */
export const plantSet = (rows, countries) => columns(rows, countries, (r) => r[4], (r) => r[2], (r) => year(r[5]));
/** One point per city that has chip plants. A plant: maker, Chinese maker, site, local site name, type, status, year, nm, wafer. */
export function fabSet(cities, countries) {
  const start = (f) => (f[5] ? 29 : year(f[6])), d = columns(cities.map((c) => [c.lat, c.lon, c]), countries, (r) => r[2].cc, (r) => r[2].list.length, (r) => Math.min(...r[2].list.map(start)));
  d.info = cities; d.cum = new Uint32Array(30); for (const c of cities) for (const f of c.list) d.cum[start(f)]++; for (let i = 1; i < 30; i++) d.cum[i] += d.cum[i - 1];
  return d;
}
/** Other factories: lat, lon, name, English name, type, country. */
export const factorySet = (rows, countries) => columns(rows, countries, (r) => r[5], () => 1, () => 0);
/** Data centre rows: lat, lon, name, operator, country. */
export const centreSet = (rows, countries) => columns(rows, countries, (r) => r[4], () => 1, () => 0);

export const lonOf = (x) => (x / GRID) * 360 - 180;
export const latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y / GRID))) * 180) / Math.PI;
export const xOf = (lon) => ((lon + 180) / 360) * GRID;
export const yOf = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * GRID; };
/** Metres on the ground per grid unit at a latitude. */
export const metresPerUnit = (lat) => (40075016.7 * Math.cos((lat * Math.PI) / 180)) / GRID;
/** Hectares from the packed size byte. */
export const hectares = (s) => 2 ** ((s - 1) / 12);
/** Quarter index → year and quarter; 0 means the last quarter of 2017 or before. */
export const quarter = (q) => ({ year: 2017 + Math.floor((q + 3) / 4), part: ((q + 3) % 4) + 1 });
/** Megawatts: about 0.55 per hectare of panels (0.4–0.7 in practice), 2.2 per turbine on land and 5 at sea. Rough averages. */
export const POWER = { solar: 0.55, onshore: 2.2, offshore: 5 };

/** Running totals by country and quarter: hectares when the set has sizes, otherwise how many. */
export function totals(set, countries, last) {
  const by = new Map();
  for (let i = 0; i < set.n; i++) { const c = countries[set.c[i]]; if (!c) continue; let a = by.get(c); if (!a) by.set(c, a = new Float64Array(last + 1)); a[Math.min(last, set.q[i])] += set.w ? set.w[i] : set.s ? hectares(set.s[i]) : 1; }
  by.forEach((a) => { for (let i = 1; i <= last; i++) a[i] += a[i - 1]; });
  return by;
}

/** Everything within `km` of a point: how many of each, and the nearest one. */
export function nearby(set, lon, lat, km, until = 255) {
  const cx = xOf(lon), cy = yOf(lat), m = metresPerUnit(lat) / 1000, r = km / m; let n = 0, best = Infinity, at = -1;
  for (let i = 0; i < set.n; i++) {
    if (set.q && set.q[i] > until) continue;
    const dx = set.x[i] - cx, dy = set.y[i] - cy, d = dx * dx + dy * dy;
    if (d < best) { best = d; at = i; }
    if (d <= r * r) n++;
  }
  return { n, at, km: at < 0 ? null : Math.sqrt(best) * m };
}
