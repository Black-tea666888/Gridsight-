// Construction timeline: when was each patch of ground built, how fast, and has it stopped?
// Looks at each pixel's whole history, so ploughed fields, dry seasons and stray cloud do not add up as
// construction: only a lasting step that stands out from the pixel's own seasonal swing counts.
// Pure functions.

const DAY = 864e5, MONTH = 30.44;
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);

export const MIN_SPAN_DAYS = 120;
export const MAX_DATES = 10;
/** Extra scenes read inside the interval where building began. */
export const EXTRA_DATES = 3;
/** Colours from first built to last built. */
export const RAMP = [[31, 60, 255], [122, 43, 214], [208, 51, 127], [255, 90, 31], [255, 197, 61]];

/** Evenly spaced dates after the baseline, ending today. [] when the baseline is too recent. */
export function timelineDates(baseline, today) {
  const a = ms(baseline), b = ms(today), days = (b - a) / DAY;
  if (!(days >= MIN_SPAN_DAYS)) return [];
  const n = Math.max(4, Math.min(MAX_DATES, Math.round(days / 73)));
  return Array.from({ length: n }, (_, i) => iso(a + ((b - a) * (i + 1)) / n));
}

const lg = (v) => Math.log(Math.max(0, v) + 0.03);
/** Tuned on real pixels from 12 sites (see methods.html). */
export const RULES = { step: 0.22, firstStep: 0.3, noise: 2, ndviMax: 0.33, ndviMean: 0.25, wet: 0.3, cap: 0.35 };

/**
 * Find the date each pixel changed for good. scenes[0] is the baseline; each has green, red, nir, swir and a
 * valid mask. Every pixel's whole history is split at its best break: the step must be large, larger than its
 * own seasonal ups and downs, and what follows must be neither vegetation nor water.
 * Returns Uint8Array: 0 = not built, k = built from date k (1-based); the last index also holds changes seen
 * too few times to confirm.
 */
export function detectBuilt(scenes, width, height, rules = RULES) {
  const T = scenes.length, n = width * height, B = ['red', 'nir', 'swir'], LAST = T - 1;
  const step = Math.max(1, Math.floor(n / 8000));
  const shift = scenes.map((s, k) => B.map((b) => {
    if (!k) return 0;
    const a = [];
    for (let i = 0; i < n; i += step) if (s.valid[i] && scenes[0].valid[i]) a.push(lg(s[b][i]) - lg(scenes[0][b][i]));
    if (!a.length) return 0;
    a.sort((x, y) => x - y);
    return Math.max(-rules.cap, Math.min(rules.cap, a[a.length >> 1]));
  }));
  const raw = new Uint8Array(n), x = new Float64Array(T * 3), nv = new Float64Array(T), wet = new Uint8Array(T), at = new Int32Array(T);
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let k = 0; k < T; k++) {
      const s = scenes[k];
      if (!s.valid[i]) continue;
      for (let b = 0; b < 3; b++) x[m * 3 + b] = lg(s[B[b]][i]) - shift[k][b];
      nv[m] = (s.nir[i] - s.red[i]) / (s.nir[i] + s.red[i] + 1e-6);
      wet[m] = s.green[i] > s.swir[i] ? 1 : 0;
      at[m++] = k;
    }
    if (m < 4) continue;
    let c = 0, size = 0, sse = Infinity;
    for (let q = 1; q < m; q++) {
      let d = 0, e = 0;
      for (let b = 0; b < 3; b++) {
        let a = 0, z = 0;
        for (let j = 0; j < q; j++) a += x[j * 3 + b];
        for (let j = q; j < m; j++) z += x[j * 3 + b];
        a /= q; z /= m - q; d += (z - a) ** 2;
        for (let j = 0; j < m; j++) e += (x[j * 3 + b] - (j < q ? a : z)) ** 2;
      }
      if (e < sse) { sse = e; c = q; size = Math.sqrt(d / 3); }
    }
    const after = m - c, noise = Math.sqrt(sse / 3 / Math.max(1, m - 2));
    if (size < (c === 1 ? rules.firstStep : rules.step) || size < rules.noise * noise) continue;
    let hi = 0, mean = 0, w = 0, greenBefore = false;
    for (let j = c; j < m; j++) { if (nv[j] > rules.ndviMax) hi++; mean += nv[j] / after; w += wet[j]; }
    for (let j = 0; j < c; j++) if (nv[j] > 0.4) greenBefore = true;
    if (hi > after * 0.2 || mean > rules.ndviMean || w > after * rules.wet) continue;
    raw[i] = after < 2 || (greenBefore && after < 4) ? LAST : at[c];
  }
  // Drop specks: a built pixel needs at least two built neighbours.
  const out = new Uint8Array(n);
  for (let y = 0; y < height; y++) for (let q = 0; q < width; q++) {
    const i = y * width + q;
    if (!raw[i]) continue;
    let near = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && y + dy >= 0 && y + dy < height && q + dx >= 0 && q + dx < width && raw[i + dy * width + dx]) near++;
    if (near >= 2) out[i] = raw[i];
  }
  return out;
}

/** Cumulative hectares per date. The newest date's additions are reported as `pendingHa`. */
export function buildCurve(onset, dates, pixelHa) {
  const add = new Array(dates.length + 1).fill(0);
  for (let i = 0; i < onset.length; i++) if (onset[i]) add[onset[i]]++;
  const ha = []; let sum = 0;
  for (let k = 1; k <= dates.length; k++) { if (k < dates.length) sum += add[k]; ha.push(Math.round(sum * pixelHa * 100) / 100); }
  return { ha, pendingHa: Math.round(add[dates.length] * pixelHa * 100) / 100 };
}

/**
 * Dates worth adding to pin down when building began: evenly spread inside the start interval.
 * [] when nothing lasting was built or the interval is already short.
 */
export function startDates(b, minGapDays = 75) {
  const d = describeBuild(b);
  if (!d.startFrom || !d.startTo) return [];
  const a = ms(d.startFrom), z = ms(d.startTo), days = (z - a) / DAY;
  const n = Math.min(EXTRA_DATES, Math.floor(days / (minGapDays / 2)) - 1);
  return days < minGapDays || n < 1 ? [] : Array.from({ length: n }, (_, i) => iso(a + ((z - a) * (i + 1)) / (n + 1)));
}

/**
 * Reading of a timeline { baseline, dates, ha, pendingHa, areaHa }.
 * state: 'few' | 'none' | 'growing' | 'level'. Rates are hectares per month.
 */
export function describeBuild(b) {
  const n = b?.dates?.length || 0;
  if (n < 4) return { state: 'few' };
  const total = b.ha[n - 1];
  if (total < Math.max(1, 0.01 * (b.areaHa || 0))) return { state: 'none', total };
  const at = [b.baseline, ...b.dates], v = [0, ...b.ha];
  const rate = (i, j) => (v[j] - v[i]) / Math.max(0.5, (ms(at[j]) - ms(at[i])) / DAY / MONTH);
  // Rates are taken over at least half a year, so closely spaced dates cannot exaggerate a burst.
  const back = (j) => { let i = j - 1; while (i > 0 && ms(at[j]) - ms(at[i]) < 180 * DAY) i--; return i; };
  let peak = 0, peakAt = 1;
  for (let j = 1; j < n; j++) { const r = rate(back(j), j); if (r > peak) { peak = r; peakAt = j; } }
  let from = Math.max(0, n - 3);
  while (from > 0 && ms(at[n - 1]) - ms(at[from]) < 180 * DAY) from--;
  const recent = rate(from, n - 1); // the last two confirmed steps
  const s = v.findIndex((x) => x >= 0.1 * total);
  const e = v.findIndex((x) => x >= 0.9 * total);
  return {
    state: recent < 0.15 * peak ? 'level' : 'growing', total, recent, peak,
    startFrom: at[s - 1], startTo: at[s], peakFrom: at[back(peakAt)], peakTo: at[peakAt], levelAt: at[e],
  };
}

export function rampColor(k, n) {
  const x = n <= 1 ? 0 : ((k - 1) / (n - 1)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), f = x - i;
  return RAMP[i].map((c, j) => Math.round(c + (RAMP[i + 1][j] - c) * f));
}

/** Nearest-neighbour shrink of the index map, so it can be stored. */
export function shrinkMap(map, width, height, maxSide = 320) {
  const k = Math.max(1, Math.max(width, height) / maxSide);
  const w = Math.max(1, Math.round(width / k)), h = Math.max(1, Math.round(height / k)), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = map[Math.min(height - 1, Math.floor((y + 0.5) * height / h)) * width + Math.min(width - 1, Math.floor((x + 0.5) * width / w))];
  return { map: out, width: w, height: h };
}

/** Run-length text encoding of the index map ("count*value" in base 36): small, and safe to store. */
export function packMap(map) {
  let s = '';
  for (let i = 0; i < map.length;) { let j = i; while (j < map.length && map[j] === map[i]) j++; s += `${(j - i).toString(36)}${String.fromCharCode(65 + map[i])}`; i = j; }
  return s;
}
export function unpackMap(s, length) {
  const out = new Uint8Array(length); let p = 0;
  for (const m of String(s || '').matchAll(/([0-9a-z]+)([A-Z])/g)) { const n = parseInt(m[1], 36); out.fill(m[2].charCodeAt(0) - 65, p, Math.min(length, p + n)); p += n; if (p >= length) break; }
  return out;
}

/** RGBA of everything built up to date `upto` (1-based). */
export function onsetRgba(map, n, upto = n, alpha = 225) {
  const lut = Array.from({ length: n + 1 }, (_, k) => (k ? rampColor(k, n) : [0, 0, 0]));
  const out = new Uint8ClampedArray(map.length * 4);
  for (let i = 0; i < map.length; i++) { const k = map[i]; if (!k || k > upto || k > n) continue; const c = lut[k]; out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = alpha; }
  return out;
}

const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

/** Validate a stored timeline (it can come from an imported backup). Returns null when unusable. */
export function normalizeBuild(b) {
  if (!b || typeof b !== 'object' || !isDate(b.baseline) || !Array.isArray(b.dates) || !Array.isArray(b.ha)) return null;
  const n = b.dates.length;
  if (n < 2 || n > MAX_DATES + EXTRA_DATES || b.ha.length !== n || !b.dates.every(isDate) || !b.ha.every((v) => Number.isFinite(v) && v >= 0)) return null;
  const w = Number(b.w), h = Number(b.h);
  const okMap = Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 400 && h <= 400 && /^[0-9a-zA-Z]+$/.test(b.map || '');
  return {
    baseline: b.baseline, dates: [...b.dates], ha: b.ha.map(Number), pendingHa: Number(b.pendingHa) || 0, areaHa: Number(b.areaHa) || 0,
    mode: b.mode === 'radar' ? 'radar' : 'optical', madeAt: isDate(b.madeAt) ? b.madeAt : null, w: okMap ? w : 0, h: okMap ? h : 0, map: okMap ? b.map : '',
  };
}

/** Step chart of cumulative built hectares over real time; `cursor` (1-based) marks the selected date. */
export function buildSvg(b, { W = 640, H = 210, cursor = 0, label = 'Hectares built over time', day = (d) => d } = {}) {
  const n = b.dates.length, pad = { l: 52, r: 14, t: 14, b: 28 };
  const t0 = ms(b.baseline), t1 = ms(b.dates[n - 1]);
  const top = Math.max(1, b.ha[n - 1] + b.pendingHa) * 1.08;
  const x = (d) => pad.l + ((ms(d) - t0) / (t1 - t0)) * (W - pad.l - pad.r), y = (v) => H - pad.b - (v / top) * (H - pad.t - pad.b);
  const f = (v) => v.toFixed(1), num = (v) => (v >= 10 || v === 0 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1));
  const at = [b.baseline, ...b.dates.slice(0, -1)], v = [0, ...b.ha.slice(0, -1)];
  const line = at.map((d, i) => `${f(x(d))},${f(y(v[i]))}`).join(' ');
  const last = b.dates[n - 1], end = b.ha[n - 1];
  const rgb = (k) => `rgb(${rampColor(k, n).join(' ')})`;
  const muted = 'var(--muted,#4d5470)';
  const dots = b.dates.map((d, i) => `<g class="bpt" data-k="${i + 1}"><rect x="${f(x(d) - 14)}" y="0" width="28" height="${H}" fill="transparent"/><circle cx="${f(x(d))}" cy="${f(y(b.ha[i] + (i === n - 1 ? b.pendingHa : 0)))}" r="${cursor === i + 1 ? 7 : 4.5}" fill="${i === n - 1 ? 'var(--panel,#fff)' : rgb(i + 1)}" stroke="${i === n - 1 ? rgb(n) : 'var(--panel,#fff)'}" stroke-width="2"><title>${d}: ${num(b.ha[i] + (i === n - 1 ? b.pendingHa : 0))} ha</title></circle></g>`).join('');
  const cur = cursor ? `<line x1="${f(x(b.dates[cursor - 1]))}" x2="${f(x(b.dates[cursor - 1]))}" y1="${pad.t}" y2="${H - pad.b}" stroke="${muted}" stroke-dasharray="3 3"/>` : '';
  const ticks = [0, 0.5, 1].map((q) => { const val = (top / 1.08) * q; return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${f(y(val))}" y2="${f(y(val))}" stroke="var(--line,#d6daea)"/><text x="${pad.l - 6}" y="${f(y(val) + 4)}" text-anchor="end" font-size="11" fill="${muted}">${num(val)}</text>`; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${label}">${ticks}
<polygon points="${f(x(b.baseline))},${f(y(0))} ${line} ${f(x(at[at.length - 1]))},${f(y(0))}" fill="#1f3cff" fill-opacity=".1"/>
<polyline points="${line}" fill="none" stroke="var(--cobalt,#1f3cff)" stroke-width="2.5" stroke-linejoin="round"/>
<line x1="${f(x(at[at.length - 1]))}" y1="${f(y(v[v.length - 1]))}" x2="${f(x(last))}" y2="${f(y(end + b.pendingHa))}" stroke="var(--cobalt,#1f3cff)" stroke-width="2" stroke-dasharray="5 4"/>${cur}${dots}
<text x="${pad.l}" y="${H - 8}" font-size="11" fill="${muted}">${day(b.baseline)}</text><text x="${W - pad.r}" y="${H - 8}" text-anchor="end" font-size="11" fill="${muted}">${day(last)}</text></svg>`;
}

/** Plain-language reading; `t` translates, `fmt(v, digits)` formats numbers. */
export function buildText(b, t, fmt, solar = false, gap = ' ', day = (d) => d) {
  const d = describeBuild(b);
  if (d.state === 'few') return t('bdFew');
  if (d.state === 'none') return t('bdNone');
  const p = [t('bdStart', { a: day(d.startFrom), b: day(d.startTo) }), t('bdTotal', { ha: fmt(d.total, d.total < 10 ? 1 : 0) })];
  if (d.state === 'level') p.push(t('bdLevel', { d: day(d.levelAt) }));
  else p.push(t('bdGrowing', { r: fmt(d.recent, 1) }) + (solar ? gap + t('bdMw', { mw: fmt(d.recent * 0.55, 1) }) : ''));
  if (b.pendingHa >= 1) p.push(t('bdPending', { ha: fmt(b.pendingHa, b.pendingHa < 10 ? 1 : 0) }));
  return p.join(gap);
}
