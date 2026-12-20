// Pixel-level indices and change classification. Pure functions, no DOM.

export const CLASSES = {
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
  1: [255, 90, 31],
  2: [222, 170, 20],
  3: [42, 157, 143],
  4: [69, 123, 157],
  5: [140, 90, 230],
  6: [214, 40, 120],
  7: [0, 150, 200],
};

export const DEFAULT_THRESHOLDS = { magnitude: 0.08, ndvi: 0.15, ndbi: 0.1, ndwi: 0.2, darken: 0.05 };

// SCL classes treated as invalid: 0 no data, 1 saturated, 3 cloud shadow, 8/9 cloud, 10 cirrus, 11 snow.
const BAD_SCL = new Set([0, 1, 3, 8, 9, 10, 11]);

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

/** Classify one pixel's change from before (a) to after (b). */
export function classifyPixel(a, b, t = DEFAULT_THRESHOLDS) {
  const dr = b.red - a.red, dn = b.nir - a.nir, ds = b.swir - a.swir;
  const mag = Math.sqrt(dr * dr + dn * dn + ds * ds);
  const dNdvi = b.ndvi - a.ndvi;
  const dNdbi = b.ndbi - a.ndbi;
  const dNdwi = b.ndwi - a.ndwi;
  if (mag < t.magnitude && Math.abs(dNdvi) < t.ndvi && Math.abs(dNdwi) < t.ndwi) return CLASSES.NONE;
  if (Math.abs(dNdwi) >= t.ndwi && (a.ndwi > 0 || b.ndwi > 0)) return CLASSES.WATER;
  if (dNdbi >= t.ndbi && dNdvi <= -t.ndvi * 0.5) return CLASSES.BUILT;
  // A bare or sparse surface turning clearly darker (sand or soil → panels, asphalt, roofs).
  // Ratio indices are unreliable here: darkening alone can push NDVI up without any vegetation.
  const dBright = (dr + dn + ds) / 3;
  if (dBright <= -t.darken && b.ndvi < 0.35 && a.ndvi < 0.35) return CLASSES.BUILT;
  // Vegetation classes need real vegetation on the relevant date.
  if (dNdvi <= -t.ndvi && a.ndvi >= 0.3) return CLASSES.VEG_LOSS;
  if (dNdvi >= t.ndvi && b.ndvi >= 0.35) return CLASSES.VEG_GAIN;
  return mag >= t.magnitude ? CLASSES.OTHER : CLASSES.NONE;
}

/**
 * Compare two co-registered scenes.
 * before/after: { red, green, blue, nir, swir, scl?, raw0 } typed arrays of equal length.
 * Returns class array plus summary statistics.
 */
/**
 * Experimental solar-panel test for one pixel (surface reflectance). PV arrays read as dark, non-vegetated
 * surfaces: moderate-to-low brightness, little vegetation signal, SWIR not far above NIR. Tuned on
 * Sentinel-2 L2A over desert solar parks, where panels mixed with gaps average about 0.10–0.20.
 */
export function isPV(b, i) {
  const r = b.red[i], n = b.nir[i], s = b.swir[i];
  const bright = (r + n + s) / 3;
  return bright > 0.03 && bright < 0.2 && nd(n, r) < 0.3 && s <= n * 1.6;
}

export function compare(before, after, pixelAreaM2, t = DEFAULT_THRESHOLDS, opts = {}) {
  const n = before.red.length;
  const aoi = opts.aoiMask || null;
  const pv = new Uint8Array(n);
  let pvN = 0, newPvN = 0, inside = 0;
  const ia = indices(before), ib = indices(after);
  const va = validMask(before.scl, before), vb = validMask(after.scl, after);
  const cls = new Uint8Array(n);
  const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 255: 0 };
  let sumA = 0, sumB = 0, sumBa = 0, sumBb = 0, valid = 0;
  for (let i = 0; i < n; i++) {
    if (aoi && !aoi[i]) { cls[i] = CLASSES.OUTSIDE; continue; }
    inside++;
    if (!va[i] || !vb[i]) { cls[i] = CLASSES.INVALID; counts[255]++; continue; }
    if (isPV(after, i)) { const isNew = !isPV(before, i); pv[i] = isNew ? 2 : 1; pvN++; if (isNew) newPvN++; }
    const c = classifyPixel(
      { red: before.red[i], nir: before.nir[i], swir: before.swir[i], ndvi: ia.ndvi[i], ndbi: ia.ndbi[i], ndwi: ia.ndwi[i] },
      { red: after.red[i], nir: after.nir[i], swir: after.swir[i], ndvi: ib.ndvi[i], ndbi: ib.ndbi[i], ndwi: ib.ndwi[i] },
      t,
    );
    cls[i] = c;
    counts[c]++;
    valid++;
    sumA += ia.ndvi[i]; sumB += ib.ndvi[i];
    sumBa += ia.ndbi[i]; sumBb += ib.ndbi[i];
  }
  const ha = (c) => (counts[c] * pixelAreaM2) / 1e4;
  const changed = counts[1] + counts[2] + counts[3] + counts[4] + counts[5];
  return {
    classes: cls,
    pv,
    stats: {
      pixels: inside,
      validPct: inside ? (valid / inside) * 100 : 0,
      changedPct: valid ? (changed / valid) * 100 : 0,
      changedHa: (changed * pixelAreaM2) / 1e4,
      validHa: (valid * pixelAreaM2) / 1e4,
      byClassHa: { built: ha(1), vegLoss: ha(2), vegGain: ha(3), water: ha(4), other: ha(5) },
      infraHa: ha(1) + ha(4) + ha(5),
      pvHa: (pvN * pixelAreaM2) / 1e4,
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

/** RGBA overlay of change classes (transparent where no change). */
export function classOverlay(cls, alpha = 200) {
  const out = new Uint8ClampedArray(cls.length * 4);
  for (let i = 0; i < cls.length; i++) {
    const c = CLASS_COLORS[cls[i]];
    if (c) { out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = alpha; }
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

/** Alert decision for a monitored site. */
export function shouldAlert(stats, thresholdPct, minValidPct = 40) {
  return stats.validPct >= minValidPct && stats.changedPct >= thresholdPct;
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
export function compareRadar(before, after, width, height, pixelAreaM2, thresholdDb = 3, opts = {}) {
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

/** Defaults for bright point targets (wind turbines and other lone tall metal structures). */
export const TARGET_DEFAULTS = { minDb: 0, contrastDb: 8, bgRadius: 7, peakRadius: 3, clutterRadius: 4, clutterDb: -3, maxClutter: 8, minSepM: 120, matchM: 40 };

/**
 * Bright isolated point targets in one radar scene (linear VV backscatter).
 * A target is a local peak at least `minDb` that stands `contrastDb` above the mean of its
 * surroundings, with few other bright pixels nearby (rejects towns, industry and steep slopes),
 * and at least `minSepM` from a brighter target (one per turbine).
 * Returns [{ x, y, db }] in grid pixels.
 */
export function detectBrightTargets(vv, width, height, pixelM = 10, opts = {}, aoiMask = null) {
  const o = { ...TARGET_DEFAULTS, ...opts };
  const n = width * height;
  const db = new Float32Array(n);
  const sum = new Float32Array((width + 1) * (height + 1)), cnt = new Uint32Array((width + 1) * (height + 1));
  const bright = new Uint32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rs = 0, rc = 0, rb = 0;
    for (let x = 0; x < width; x++) {
      const v = vv[y * width + x];
      const ok = v > 0;
      db[y * width + x] = ok ? toDb(v) : -Infinity;
      if (ok) { rs += v; rc++; if (db[y * width + x] >= o.clutterDb) rb++; }
      const k = (y + 1) * (width + 1) + x + 1;
      sum[k] = sum[k - width - 1] + rs; cnt[k] = cnt[k - width - 1] + rc; bright[k] = bright[k - width - 1] + rb;
    }
  }
  const box = (arr, x, y, r) => {
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(width, x + r + 1), y1 = Math.min(height, y + r + 1);
    const w1 = width + 1;
    return arr[y1 * w1 + x1] - arr[y0 * w1 + x1] - arr[y1 * w1 + x0] + arr[y0 * w1 + x0];
  };
  const cands = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, d = db[i];
    if (!(d >= o.minDb) || (aoiMask && !aoiMask[i])) continue;
    let peak = true;
    for (let dy = -o.peakRadius; dy <= o.peakRadius && peak; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -o.peakRadius; dx <= o.peakRadius; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= width || (!dx && !dy)) continue;
        const e = db[yy * width + xx];
        if (e > d || (e === d && yy * width + xx < i)) { peak = false; break; }
      }
    }
    if (!peak) continue;
    const c = box(cnt, x, y, o.bgRadius) - 1;
    if (c < 8) continue;
    const bg = (box(sum, x, y, o.bgRadius) - vv[i]) / c;
    if (!(bg > 0) || d - toDb(bg) < o.contrastDb) continue;
    if (box(bright, x, y, o.clutterRadius) > o.maxClutter) continue;
    cands.push({ x, y, db: Math.round(d * 10) / 10 });
  }
  cands.sort((a, b) => b.db - a.db);
  const sep = (o.minSepM / pixelM) ** 2, out = [];
  for (const c of cands) if (!out.some((p) => (p.x - c.x) ** 2 + (p.y - c.y) ** 2 < sep)) out.push(c);
  return out;
}

/** Pair targets between dates; marks after-targets with no before-target within maxPx as new. */
export function matchTargets(before, after, maxPx) {
  const near = (p, list) => list.some((q) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 <= maxPx * maxPx);
  const afterOut = after.map((p) => ({ ...p, isNew: !near(p, before) }));
  const gone = before.filter((p) => !near(p, after)).map((p) => ({ ...p, gone: true }));
  return { before: before.length, after: after.length, added: afterOut.filter((p) => p.isNew).length, gone: gone.length, points: [...afterOut, ...gone] };
}

/** Radar comparison job with hotspots (for the worker or inline use). */
export function analyzeRadarPair(before, after, pixelAreaM2, thresholdDb, width, height, opts = {}) {
  const { classes, stats } = compareRadar(before, after, width, height, pixelAreaM2, thresholdDb, opts);
  const pixelM = Math.sqrt(pixelAreaM2) || 10;
  const tb = detectBrightTargets(before.vv, width, height, pixelM, opts.targets, opts.aoiMask);
  const ta = detectBrightTargets(after.vv, width, height, pixelM, opts.targets, opts.aoiMask);
  const targets = matchTargets(tb, ta, Math.max(1, TARGET_DEFAULTS.matchM / pixelM));
  Object.assign(stats, { targetsBefore: targets.before, targetsAfter: targets.after, targetsNew: targets.added, targetsGone: targets.gone });
  return { classes, stats, rawHotspots: hotspots(classes, width, height, 4, 12), targets: targets.points };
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
  } else {
    reasons.push('radarNoise');
    score += 1;
  }
  if (s.pixels < 400) { score += 1; reasons.push('small'); }
  return { level: score >= 3 ? 'low' : score >= 1 ? 'medium' : 'high', reasons };
}
