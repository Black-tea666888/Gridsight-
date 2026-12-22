// Pixel-level indices and change classification. Pure functions, no DOM.

export const CLASSES = {
  MAYBE: 8, // built in the after photo, but not yet in the confirming one
  NONE: 0,
  BUILT: 1,      // new built / bare / panel surface (NDBI up, NDVI down)
  VEG_LOSS: 2,   // vegetation loss
  VEG_GAIN: 3,   // vegetation gain
  WATER: 4,      // water extent change
  OTHER: 5,      // strong spectral change of another kind
  RADAR_UP: 6,   // radar backscatter increase (new structures, metal, panels)
  RADAR_DOWN: 7, // radar backscatter decrease (removed structures, smoothing, flooding)
  OUTSIDE: 254,  // outside a drawn polygon
  INVALID: 255,  // cloud, shadow or no data in either date
};

export const CLASS_COLORS = {
  8: [255, 196, 96],
  1: [255, 90, 31],
  2: [222, 170, 20],
  3: [42, 157, 143],
  4: [69, 123, 157],
  5: [140, 90, 230],
  6: [214, 40, 120],
  7: [0, 150, 200],
};

export const DEFAULT_THRESHOLDS = { magnitude: 0.08, ndvi: 0.15, ndbi: 0.1, ndwi: 0.2 };

// SCL classes treated as invalid: 0 no data, 1 saturated, 3 cloud shadow, 8/9 cloud, 10 cirrus, 11 snow.
export const BAD_SCL = new Set([0, 1, 3, 8, 9, 10, 11]);

export function nd(a, b) {
  const s = a + b;
  return s === 0 ? 0 : (a - b) / s;
}

/** Build a validity mask from SCL values and reflectance no-data. */
export function validMask(scl, bands) {
  const n = bands.red.length;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const ok = (!scl || !BAD_SCL.has(scl[i])) && bands.red[i] > -0.05 && bands.nir[i] > -0.05 && bands.raw0[i] !== 1;
    m[i] = ok ? 1 : 0;
  }
  return m;
}

/** Per-pixel indices for one date. bands values are surface reflectance (0..1). */
export function indices(b) {
  const n = b.red.length;
  const ndvi = new Float32Array(n);
  const ndbi = new Float32Array(n);
  const ndwi = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    ndvi[i] = nd(b.nir[i], b.red[i]);
    ndbi[i] = nd(b.swir[i], b.nir[i]);
    ndwi[i] = nd(b.green[i], b.nir[i]);
  }
  return { ndvi, ndbi, ndwi };
}

/** Log reflectance; the small floor keeps dark water from producing huge ratios. */
const lg = (v) => Math.log(Math.max(0, v) + 0.03);

/**
 * What changed across the whole scene between two dates: haze, sun angle, a dry or green season.
 * Median log change per band (red, NIR, SWIR), capped so a mostly built-over area cannot hide itself,
 * and whether the after date falls in a green season.
 */
export function sceneShift(before, after, va, vb, cap = 0.3) {
  const n = before.red.length, step = Math.max(1, Math.floor(n / 20000));
  const d = [[], [], []], nv = [];
  for (let i = 0; i < n; i += step) {
    if (!va[i] || !vb[i]) continue;
    d[0].push(lg(after.red[i]) - lg(before.red[i])); d[1].push(lg(after.nir[i]) - lg(before.nir[i])); d[2].push(lg(after.swir[i]) - lg(before.swir[i]));
    nv.push(nd(after.nir[i], after.red[i]));
  }
  const at = (a, p) => { if (!a.length) return 0; a.sort((x, y) => x - y); return a[Math.floor(p * (a.length - 1))]; };
  return { shift: d.map((a) => Math.max(-cap, Math.min(cap, at(a, 0.5)))), green: at(nv, 0.5) > 0.35 };
}

const NO_SHIFT = { shift: [0, 0, 0], green: true };

/** Change of a pixel relative to the whole scene: overall size and mean (negative = got darker). */
export function relativeChange(a, b, shift = NO_SHIFT.shift) {
  const r = lg(b.red) - lg(a.red) - shift[0], n = lg(b.nir) - lg(a.nir) - shift[1], s = lg(b.swir) - lg(a.swir) - shift[2];
  return { size: Math.sqrt((r * r + n * n + s * s) / 3), mean: (r + n + s) / 3 };
}

/**
 * Classify one pixel's change from before (a) to after (b).
 * Rules were checked on real Sentinel-2 pixels from 12 sites (deserts, farmland, solar parks, fabs);
 * see methods.html. `ctx` comes from sceneShift.
 */
export function classifyPixel(a, b, t = DEFAULT_THRESHOLDS, ctx = NO_SHIFT) {
  const D = 0.25 * (t.magnitude / DEFAULT_THRESHOLDS.magnitude);
  const { size } = relativeChange(a, b, ctx.shift);
  const dNdvi = b.ndvi - a.ndvi, dNdwi = b.ndwi - a.ndwi;
  const wetA = (a.mndwi ?? -1) > 0, wetB = (b.mndwi ?? -1) > 0;
  if (size >= D && !wetB && b.ndvi <= 0.3) {
    // Bare fields look built outside the growing season, so losing vegetation only counts when the scene is green.
    const fromGreen = b.ndvi < 0.22 && b.ndbi > -0.1 && ctx.green;
    // Ground that was under water: panels are far brighter in SWIR than in NIR, wet mud is not.
    const ok = wetA ? b.swir > b.nir * 1.2 : a.ndvi < 0.3 || fromGreen;
    if (ok) return CLASSES.BUILT;
  }
  if (Math.abs(dNdwi) >= t.ndwi && (a.ndwi > 0 || b.ndwi > 0)) return CLASSES.WATER;
  if (dNdvi <= -t.ndvi && a.ndvi >= 0.3) return CLASSES.VEG_LOSS;
  if (dNdvi >= t.ndvi && b.ndvi >= 0.35) return CLASSES.VEG_GAIN;
  const mag = Math.hypot(b.red - a.red, b.nir - a.nir, b.swir - a.swir);
  return size >= D && mag >= t.magnitude ? CLASSES.OTHER : CLASSES.NONE;
}

/**
 * Experimental: does newly built ground look like solar panels? Panels are darker than the soil they cover,
 * or, over water, flat in red/NIR with bright SWIR. Only meaningful for pixels classed as built.
 */
export function isPanel(a, b, ctx = NO_SHIFT) {
  if (b.ndvi >= 0.22) return false;
  return relativeChange(a, b, ctx.shift).mean <= -0.12 || (b.nir < b.red * 1.05 && b.swir > b.nir * 1.4);
}

/**
 * Compare two co-registered scenes.
 * before/after: { red, green, blue, nir, swir, scl?, raw0 } typed arrays of equal length.
 * Returns class array plus summary statistics. infraHa / infraPct count new built surface only.
 */
export function compare(before, after, pixelAreaM2, t = DEFAULT_THRESHOLDS, opts = {}) {
  const n = before.red.length;
  const aoi = opts.aoiMask || null;
  const pv = new Uint8Array(n);
  let newPvN = 0, inside = 0;
  const ia = indices(before), ib = indices(after);
  const va = validMask(before.scl, before), vb = validMask(after.scl, after);
  const ctx = sceneShift(before, after, va, vb);
  const px = (b, ix, i) => ({ red: b.red[i], nir: b.nir[i], swir: b.swir[i], ndvi: ix.ndvi[i], ndbi: ix.ndbi[i], ndwi: ix.ndwi[i], mndwi: nd(b.green[i], b.swir[i]) });
  // A second photo from about two months earlier: ground that is really built looks built in both.
  const third = opts.confirm || null;
  const ic = third && indices(third), vc = third && validMask(third.scl, third), ctx2 = third && sceneShift(before, third, va, vc);
  // And one from about two months before the first: ground that already looked like this then is not new.
  const early = opts.earlier || null;
  const ie = early && indices(early), ve = early && validMask(early.scl, early), ctx0 = early && sceneShift(early, after, ve, vb);
  const doubt = new Uint8Array(n);
  const cls = new Uint8Array(n);
  const counts = { 8: 0, 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 255: 0 };
  let sumA = 0, sumB = 0, sumBa = 0, sumBb = 0, valid = 0;
  for (let i = 0; i < n; i++) {
    if (aoi && !aoi[i]) { cls[i] = CLASSES.OUTSIDE; continue; }
    inside++;
    if (!va[i] || !vb[i]) { cls[i] = CLASSES.INVALID; counts[255]++; continue; }
    const a = px(before, ia, i), b = px(after, ib, i);
    let c = classifyPixel(a, b, t, ctx);
    if (c === CLASSES.BUILT && early && ve[i] && classifyPixel(px(early, ie, i), b, t, ctx0) !== CLASSES.BUILT) { if (opts.width) doubt[i] = 1; else c = CLASSES.OTHER; }
    if (c === CLASSES.BUILT && third && vc[i] && classifyPixel(a, px(third, ic, i), t, ctx2) !== CLASSES.BUILT) c = CLASSES.MAYBE;
    if (c === CLASSES.BUILT && isPanel(a, b, ctx)) { pv[i] = 2; newPvN++; }
    cls[i] = c;
    counts[c]++;
    valid++;
    sumA += ia.ndvi[i]; sumB += ib.ndvi[i];
    sumBa += ia.ndbi[i]; sumBb += ib.ndbi[i];
  }
  // Judge connected patches, not single pixels. A patch smaller than ~600 m² is as likely roof glare or a shadow
  // as a new building, and a patch that mostly fails the earlier-photo test is not new: both count as other change.
  if (opts.width) {
    const min = Math.round(MIN_BUILT_M2 / pixelAreaM2);
    // The confirming photo is judged by patch as well: when most of a patch looks built in both photos, the scattered
    // pixels that missed (sun angle, a passing shadow) belong to it. Only for large patches: in dense old districts the
    // same rule raised false alarms by a quarter.
    if (third) {
      const either = cls.map((c) => (c === CLASSES.BUILT || c === CLASSES.MAYBE ? 1 : 0));
      for (const patch of patches(either, opts.width, 1)) {
        let sure = 0; for (const i of patch) if (cls[i] === CLASSES.BUILT) sure++;
        if (patch.length * pixelAreaM2 < CONFIRM_MIN_M2 || sure < patch.length * CONFIRM_SHARE) continue;
        for (const i of patch) if (cls[i] === CLASSES.MAYBE) { cls[i] = CLASSES.BUILT; counts[8]--; counts[1]++; }
      }
    }
    for (const patch of patches(cls, opts.width, CLASSES.BUILT)) {
      let fails = 0; for (const i of patch) fails += doubt[i];
      if (patch.length >= min && fails * 2 <= patch.length) continue;
      for (const i of patch) {
        cls[i] = CLASSES.OTHER; counts[1]--; counts[CLASSES.OTHER]++;
        if (pv[i]) { pv[i] = 0; newPvN--; }
      }
    }
  }
  const ha = (c) => (counts[c] * pixelAreaM2) / 1e4;
  const changed = counts[1] + counts[2] + counts[3] + counts[4] + counts[5] + counts[8];
  return {
    classes: cls,
    pv,
    stats: {
      pixels: inside,
      validPct: inside ? (valid / inside) * 100 : 0,
      changedPct: valid ? (changed / valid) * 100 : 0,
      changedHa: (changed * pixelAreaM2) / 1e4,
      validHa: (valid * pixelAreaM2) / 1e4,
      byClassHa: { built: ha(1), vegLoss: ha(2), vegGain: ha(3), water: ha(4), other: ha(5), maybe: ha(8) },
      confirmed: !!third,
      infraHa: ha(1),
      infraPct: valid ? (counts[1] / valid) * 100 : 0,
      newPvHa: (newPvN * pixelAreaM2) / 1e4,
      ndviBefore: valid ? sumA / valid : null,
      ndviAfter: valid ? sumB / valid : null,
      ndbiBefore: valid ? sumBa / valid : null,
      ndbiAfter: valid ? sumBb / valid : null,
    },
  };
}

/** Mean indices over valid pixels of one scene (for time series). */
export function sceneSummary(bands) {
  const v = validMask(bands.scl, bands);
  const ix = indices(bands);
  let n = 0, a = 0, b = 0, w = 0;
  for (let i = 0; i < v.length; i++) {
    if (!v[i]) continue;
    n++; a += ix.ndvi[i]; b += ix.ndbi[i]; w += ix.ndwi[i];
  }
  return {
    validPct: v.length ? (n / v.length) * 100 : 0,
    ndvi: n ? a / n : null,
    ndbi: n ? b / n : null,
    ndwi: n ? w / n : null,
  };
}

/** RGBA pixels for a true-colour composite with a simple percentile stretch. */
export function trueColor(b, width, height) {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  const lo = 0, hi = Math.max(0.12, percentile([b.red, b.green, b.blue], 0.98));
  for (let i = 0; i < n; i++) {
    out[i * 4] = stretch(b.red[i], lo, hi);
    out[i * 4 + 1] = stretch(b.green[i], lo, hi);
    out[i * 4 + 2] = stretch(b.blue[i], lo, hi);
    out[i * 4 + 3] = b.raw0[i] === 1 ? 0 : 255;
  }
  return out;
}

/** RGBA overlay of change classes (transparent where no change). With `focus`, new building stays solid and
 *  everything else steps back, so the answer is what the eye lands on; without any building nothing is dimmed. */
export function classOverlay(cls, alpha = 200, focus = false) {
  const quiet = focus && cls.includes(CLASSES.BUILT) ? 0.32 : 1;
  const out = new Uint8ClampedArray(cls.length * 4);
  for (let i = 0; i < cls.length; i++) {
    const c = CLASS_COLORS[cls[i]];
    if (c) { out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = cls[i] === CLASSES.BUILT || cls[i] === CLASSES.MAYBE ? alpha : alpha * quiet; }
    else if (cls[i] === CLASSES.OUTSIDE) { out[i * 4 + 3] = 0; }
    else if (cls[i] === CLASSES.INVALID) { out[i * 4] = 120; out[i * 4 + 1] = 120; out[i * 4 + 2] = 120; out[i * 4 + 3] = 70; }
  }
  return out;
}

export function percentile(arrays, p) {
  const sample = [];
  for (const arr of arrays) {
    const step = Math.max(1, Math.floor(arr.length / 4000));
    for (let i = 0; i < arr.length; i += step) if (arr[i] > 0) sample.push(arr[i]);
  }
  if (!sample.length) return 0.3;
  sample.sort((x, y) => x - y);
  return sample[Math.min(sample.length - 1, Math.floor(sample.length * p))];
}

function stretch(v, lo, hi) {
  const g = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  return Math.round(Math.pow(g, 0.85) * 255);
}

/** Alert decision for a monitored site: share of the area newly built (radar: share changed). */
export function shouldAlert(stats, thresholdPct, minValidPct = 40, ackPct = null) {
  return stats.validPct >= minValidPct && (stats.infraPct ?? stats.changedPct) >= nextAlertPct(thresholdPct, ackPct);
}

/**
 * Change level (%) that raises the next alert. After an alert is dismissed at `ackPct`,
 * the same change does not alert again: it has to grow by another `thresholdPct`.
 */
export function nextAlertPct(thresholdPct, ackPct = null) {
  return Number.isFinite(ackPct) ? Math.max(thresholdPct, ackPct + thresholdPct) : thresholdPct;
}

/**
 * Group changed pixels into connected hotspots (8-connectivity).
 * Returns components sorted by size: { pixels, cls (dominant class), cx, cy, x0, y0, x1, y1 } in grid units.
 */
export function hotspots(classes, width, height, minPixels = 4, max = 50) {
  const seen = new Uint8Array(classes.length);
  const out = [];
  const stack = new Int32Array(classes.length);
  const isChange = (c) => c >= 1 && c <= 7;
  for (let start = 0; start < classes.length; start++) {
    if (seen[start] || !isChange(classes[start])) continue;
    let sp = 0, n = 0, sx = 0, sy = 0, x0 = width, y0 = height, x1 = 0, y1 = 0;
    const counts = [0, 0, 0, 0, 0, 0, 0, 0];
    stack[sp++] = start; seen[start] = 1;
    while (sp) {
      const i = stack[--sp];
      const x = i % width, y = (i - x) / width;
      n++; sx += x; sy += y; counts[classes[i]]++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if ((dx || dy) && xx >= 0 && xx < width) {
            const j = yy * width + xx;
            if (!seen[j] && isChange(classes[j])) { seen[j] = 1; stack[sp++] = j; }
          }
        }
      }
    }
    if (n < minPixels) continue;
    let cls = 1;
    for (let c = 2; c <= 7; c++) if (counts[c] > counts[cls]) cls = c;
    out.push({ pixels: n, cls, cx: sx / n + 0.5, cy: sy / n + 0.5, x0, y0, x1: x1 + 1, y1: y1 + 1 });
  }
  out.sort((a, b) => b.pixels - a.pixels);
  return out.slice(0, max);
}

/** Full comparison job (classification + hotspots); runs in a Web Worker or inline. */
export function analyzePair(before, after, pixelAreaM2, t, width, height, opts = {}) {
  const { classes, stats, pv } = compare(before, after, pixelAreaM2, t, opts);
  return { classes, stats, pv, rawHotspots: hotspots(classes, width, height, 4, 12) };
}

/** RGBA overlay for the solar layer: existing arrays cobalt, new arrays signal orange. */
export function pvOverlay(pv, alpha = 220) {
  const out = new Uint8ClampedArray(pv.length * 4);
  for (let i = 0; i < pv.length; i++) {
    if (!pv[i]) continue;
    const c = pv[i] === 2 ? [255, 90, 31] : [31, 60, 255];
    out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = alpha;
  }
  return out;
}

/** Nearest-neighbour downsample of RGBA pixels so the longest side is at most maxSide. */
export function downsampleRgba(rgba, width, height, maxSide = 360) {
  const k = Math.max(width, height) / maxSide;
  if (k <= 1) return { rgba, width, height };
  const w = Math.max(1, Math.round(width / k)), h = Math.max(1, Math.round(height / k));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / w));
      const si = (sy * width + sx) * 4, di = (y * w + x) * 4;
      out[di] = rgba[si]; out[di + 1] = rgba[si + 1]; out[di + 2] = rgba[si + 2]; out[di + 3] = rgba[si + 3];
    }
  }
  return { rgba: out, width: w, height: h };
}

/** 3×3 box mean ignoring zero (no-data) pixels: a light speckle filter for radar. */
export function boxMean(arr, width, height) {
  const out = new Float32Array(arr.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= width) continue;
        const v = arr[yy * width + xx];
        if (v > 0) { s += v; n++; }
      }
    }
    out[y * width + x] = n ? s / n : 0;
  }
  return out;
}

export const toDb = (v) => 10 * Math.log10(v);

/**
 * Radar change: log-ratio of speckle-filtered VV (and VH) between dates.
 * A pixel changes when either polarisation moves by at least thresholdDb.
 */
export function compareRadar(before, after, width, height, pixelAreaM2, thresholdDb = 3.5, opts = {}) {
  const n = width * height;
  const aoi = opts.aoiMask || null;
  const avv = boxMean(before.vv, width, height), bvv = boxMean(after.vv, width, height);
  const avh = boxMean(before.vh, width, height), bvh = boxMean(after.vh, width, height);
  const cls = new Uint8Array(n);
  let inside = 0, valid = 0, up = 0, down = 0, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) {
    if (aoi && !aoi[i]) { cls[i] = CLASSES.OUTSIDE; continue; }
    inside++;
    if (!(avv[i] > 0 && bvv[i] > 0)) { cls[i] = CLASSES.INVALID; continue; }
    valid++;
    const dvv = toDb(bvv[i]) - toDb(avv[i]);
    const dvh = avh[i] > 0 && bvh[i] > 0 ? toDb(bvh[i]) - toDb(avh[i]) : 0;
    sa += toDb(avv[i]); sb += toDb(bvv[i]);
    const d = Math.abs(dvv) >= Math.abs(dvh) ? dvv : dvh;
    if (d >= thresholdDb) { cls[i] = CLASSES.RADAR_UP; up++; }
    else if (d <= -thresholdDb) { cls[i] = CLASSES.RADAR_DOWN; down++; }
  }
  const ha = (k) => (k * pixelAreaM2) / 1e4;
  return {
    classes: cls,
    stats: {
      pixels: inside,
      validPct: inside ? (valid / inside) * 100 : 0,
      changedPct: valid ? ((up + down) / valid) * 100 : 0,
      changedHa: ha(up + down),
      validHa: ha(valid),
      byClassHa: { radarUp: ha(up), radarDown: ha(down) },
      infraHa: ha(up + down),
      vvBeforeDb: valid ? sa / valid : null,
      vvAfterDb: valid ? sb / valid : null,
    },
  };
}

/** Mean backscatter of several passes, ignoring no-data. Averaging in linear power is what removes speckle. */
export function meanRadar(passes) {
  if (passes.length === 1) return passes[0];
  const out = { ...passes[0] };
  for (const k of ['vv', 'vh']) {
    out[k] = new Float32Array(passes[0][k].length);
    for (let i = 0; i < out[k].length; i++) {
      let v = 0, n = 0;
      for (const p of passes) if (p[k][i] > 0) { v += p[k][i]; n++; }
      out[k][i] = n ? v / n : 0;
    }
  }
  return out;
}

/** Radar comparison job with hotspots (for the worker or inline use). */
export function analyzeRadarPair(before, after, pixelAreaM2, thresholdDb, width, height, opts = {}) {
  const { classes, stats } = compareRadar(before, after, width, height, pixelAreaM2, thresholdDb, opts);
  return { classes, stats, rawHotspots: hotspots(classes, width, height, 4, 12) };
}

/** Greyscale RGBA of VV backscatter in dB (−25 … 0 dB). */
export function radarImage(b, width, height) {
  const n = width * height;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const v = b.vv[i];
    if (!(v > 0)) continue;
    const g = Math.round(Math.max(0, Math.min(1, (toDb(v) + 25) / 25)) * 255);
    out[i * 4] = g; out[i * 4 + 1] = g; out[i * 4 + 2] = g; out[i * 4 + 3] = 255;
  }
  return out;
}

/** Mean VV / VH backscatter in dB over valid pixels (for radar trends). */
export function radarSummary(b) {
  let n = 0, vv = 0, vh = 0, nh = 0;
  for (let i = 0; i < b.vv.length; i++) {
    if (!(b.vv[i] > 0)) continue;
    n++; vv += toDb(b.vv[i]);
    if (b.vh[i] > 0) { nh++; vh += toDb(b.vh[i]); }
  }
  return { validPct: b.vv.length ? (n / b.vv.length) * 100 : 0, vvDb: n ? vv / n : null, vhDb: nh ? vh / nh : null };
}

/** Day-of-year gap between two dates, wrapping around the year (0–182). */
export function seasonGapDays(a, b) {
  const doy = (s) => { const d = new Date(`${s}T00:00:00Z`); return (d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5; };
  const g = Math.abs(doy(a) - doy(b));
  return Math.round(Math.min(g, 365 - g));
}

/**
 * Plain confidence rating for a result. Returns { level: 'high'|'medium'|'low', reasons: [keys] }.
 * Reasons are i18n keys under "conf.*".
 */
export function confidence(result) {
  const s = result.stats, reasons = [];
  let score = 0;
  if (s.validPct < 60) { score += 2; reasons.push('lowClear'); } else if (s.validPct < 85) { score += 1; reasons.push('someCloud'); }
  if (result.mode !== 'radar') {
    const gap = seasonGapDays(result.before.date, result.after.date);
    if (gap > 75) { score += 2; reasons.push('season'); } else if (gap > 40) { score += 1; reasons.push('seasonSome'); }
    if (s.changedHa > 0 && (s.byClassHa.vegGain + s.byClassHa.vegLoss) / s.changedHa > 0.6) { score += 1; reasons.push('mostlyVeg'); }
    if (s.confirmed === false && s.infraHa > 0) { score += 1; reasons.push('single'); }
  } else {
    reasons.push('radarNoise');
    score += 1;
  }
  if (s.pixels < 400) { score += 1; reasons.push('small'); }
  return { level: score >= 3 ? 'low' : score >= 1 ? 'medium' : 'high', reasons };
}

export const MIN_BUILT_M2 = 600;
export const CONFIRM_SHARE = 0.6, CONFIRM_MIN_M2 = 10000;
/** 8-connected patches of class `c`, each a list of pixel indices. */
export function patches(cls, width, c) {
  const out = [], n = cls.length, seen = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (cls[s] !== c || seen[s]) continue;
    const patch = [s]; seen[s] = 1;
    for (let k = 0; k < patch.length; k++) {
      const i = patch[k], x = i % width;
      for (let dy = -width; dy <= width; dy += width) for (let dx = -1; dx <= 1; dx++) {
        const j = i + dy + dx;
        if (x + dx < 0 || x + dx >= width || j < 0 || j >= n || seen[j] || cls[j] !== c) continue;
        seen[j] = 1; patch.push(j);
      }
    }
    out.push(patch);
  }
  return out;
}

/** Pixels of class `c` in patches smaller than `min` pixels. */
export function smallPatches(cls, width, c, min) {
  return min < 2 ? [] : patches(cls, width, c).filter((p) => p.length < min).flat();
}

/** Cloud masks miss the thin edge: treat everything within ~50 m of a real cloud (at least 0.5 ha) as cloud too.
 *  Small "clouds" are mostly bright roofs and are left alone. */
export function bufferClouds(scl, width, height, pixelM = 10) {
  const cloud = new Uint8Array(scl.length); let any = false;
  for (let i = 0; i < scl.length; i++) if (scl[i] === 8 || scl[i] === 9 || scl[i] === 10) { cloud[i] = 1; any = true; }
  if (!any) return scl;
  for (const i of smallPatches(cloud, width, 1, Math.ceil(5000 / (pixelM * pixelM)))) cloud[i] = 0;
  const r = Math.max(1, Math.round(50 / pixelM));
  const spread = (src, step, len, lines, lineStep) => { // running count along one axis
    const out = new Uint8Array(src.length);
    for (let l = 0; l < lines; l++) for (let k = 0, near = -1e9; k < len + r; k++) {
      if (k < len && src[l * lineStep + k * step]) near = k;
      const c = k - r; // everything from near-r to near+r
      if (k < len && k - near <= r) out[l * lineStep + k * step] = 1;
      if (c >= 0 && near >= c) out[l * lineStep + c * step] = 1;
    }
    return out;
  };
  const wide = spread(spread(cloud, 1, width, height, width), width, height, width, 1), out = Uint8Array.from(scl);
  for (let i = 0; i < out.length; i++) if (wide[i] && !BAD_SCL.has(out[i])) out[i] = 9;
  return out;
}
