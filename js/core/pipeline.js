// Orchestration: find scenes, read them on a shared grid, compare, build time series.

import { dateWindow, monthInterval, monthSteps, PROVIDER_ORDER, sameOrbit } from './stac.js';
import { itemEpsg, polygonMask, validRing } from './geo.js';
import { validMask, meanRadar, analyzePair, analyzeRadarPair, sceneSummary, radarSummary, radarImage, trueColor, downsampleRgba, DEFAULT_THRESHOLDS } from './analysis.js';

const shiftDate = (d, days) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

export class CancelledError extends Error {
  constructor() { super('Cancelled'); this.name = 'CancelledError'; }
}

export function sceneInfo(item, provider) {
  return {
    id: item.id,
    date: String(item.properties.datetime).slice(0, 10),
    cloud: item.properties[provider.cloudProp],
    epsg: itemEpsg(item),
    baseline: item.properties['s2:processing_baseline'] || null,
  };
}

export class Pipeline {
  constructor({ stac, reader, compareFn, radarFn }) {
    this.stac = stac;
    this.reader = reader;
    // compareFn(before, after, pixelArea, thresholds, width, height) → Promise<{ classes, stats, rawHotspots }>
    this.compareFn = compareFn || (async (...args) => analyzePair(...args));
    this.radarFn = radarFn || (async (...args) => analyzeRadarPair(...args));
  }

  /**
   * Change analysis between two dates.
   * opts: { bbox, beforeDate, afterDate, windowDays, maxCloud, thresholds, onProgress, signal }
   */
  async analyze(opts) {
    // If imagery from one catalogue cannot be read (e.g. blocked by the network), retry with the next.
    let lastErr;
    for (let i = 0; i < PROVIDER_ORDER.length; i++) {
      try {
        return await this.analyzeWith(opts, PROVIDER_ORDER.slice(i));
      } catch (e) {
        if (e instanceof CancelledError || (e.code && e.code !== 'serviceDown')) throw e;
        lastErr = e;
      }
    }
    throw lastErr;
  }

  async analyzeWith(opts, order) {
    const { bbox, polygon = null, beforeDate, afterDate, windowDays = 20, maxCloud = 30, thresholds = DEFAULT_THRESHOLDS, onProgress = () => {}, signal, minClear = 70, maxTries = 3 } = opts;
    const check = () => { if (signal?.aborted) throw new CancelledError(); };

    onProgress('search', 0.05);
    const a = await this.stac.search(bbox, dateWindow(beforeDate, windowDays), maxCloud, beforeDate, order);
    check();
    if (!a.items.length) throw codeError('noBefore');
    const b = await this.stac.search(bbox, dateWindow(afterDate, windowDays), maxCloud, afterDate, [a.provider.id]);
    check();
    if (!b.items.length) throw codeError('noAfter');

    const epsg = itemEpsg(a.items[0]);
    const beforeCands = a.items.filter((it) => itemEpsg(it) === epsg);
    if (!b.items.some((it) => itemEpsg(it) === epsg)) throw codeError('crsMismatch');

    const provider = a.provider;
    const grid = this.reader.gridFor(a.items[0], bbox, epsg);
    this.reader.signHref = (p, h) => this.stac.signHref(p, h);

    // Catalogue cloud cover is per tile: the area itself may still be cloudy. Read up to maxTries
    // candidates per date and keep the first that is at least minClear % clear (else the clearest).
    let done = 0;
    const total = 12;
    const tick = () => { done = Math.min(total - 1, done + 1); onProgress('read', 0.1 + (0.8 * done) / total); check(); };
    // The cloud mask is one small file: look at several dates first, then load the clearest (nearest date first when equally clear).
    const clearest = async (cands) => { const r = await this.clearestFirst(provider, cands, grid); check(); return r; };
    const pick = async (first, exclude, date) => {
      let best = null, { list: cands, best: top } = await clearest(first.filter((c) => c.id !== exclude));
      if (top != null && top < 80 && windowDays < 45) { // nothing clear near the date: look a little further away
        const wide = await this.stac.search(bbox, dateWindow(date, 50), maxCloud, date, [provider.id]).catch(() => null);
        const more = (wide?.items || []).filter((it) => itemEpsg(it) === epsg && it.id !== exclude && !first.slice(0, 6).some((f) => f.id === it.id));
        const far = more.length ? await clearest(more) : { best: null };
        if (far.best > top + 5) cands = far.list;
      }
      for (const it of cands.slice(0, maxTries)) {
        const bands = await this.reader.readScene(provider, it, grid, tick);
        const clear = sceneSummary(bands).validPct;
        if (!best || clear > best.clear) best = { it, bands, clear };
        if (clear >= minClear) break;
      }
      return best;
    };
    // Meanwhile fetch a photo from about two months before the after date, to confirm what looks built.
    const confirmDate = shiftDate(afterDate, -75);
    const third = opts.confirm === false || confirmDate < shiftDate(beforeDate, 60) ? Promise.resolve(null)
      : this.sceneNear({ bbox, date: confirmDate, windowDays: 30, maxCloud: Math.max(maxCloud, 40), like: { providerId: provider.id, epsg, grid }, minClear: 70, floor: 40, maxTries: 2, signal }).catch(() => null);
    const earlier = opts.confirm === false ? Promise.resolve(null)
      : this.sceneNear({ bbox, date: shiftDate(beforeDate, -75), windowDays: 40, maxCloud: Math.max(maxCloud, 40), like: { providerId: provider.id, epsg, grid }, minClear: 70, floor: 40, maxTries: 2, signal }).catch(() => null);
    // Both dates load together; only when they landed on the same photo is the later one chosen again.
    const afterCands = b.items.filter((it) => itemEpsg(it) === epsg);
    let [A, B] = await Promise.all([pick(beforeCands, null, beforeDate), pick(afterCands, null, afterDate)]);
    if (!A) throw codeError('noBefore');
    if (B?.it.id === A.it.id) B = await pick(afterCands, A.it.id, afterDate);
    if (!B) throw codeError('sameScene');
    if (A.clear < 5 || B.clear < 5) throw codeError('allCloud');
    const before = A.it, after = B.it, sa = A.bands, sb = B.bands;

    let C = await third;
    check();
    if (C && (C.id === before.id || C.id === after.id)) C = null;
    let D = await earlier;
    check();
    if (D && (D.id === before.id || D.date >= String(before.properties.datetime).slice(0, 10))) D = null;
    onProgress('compare', 0.92);
    const pixelArea = ((grid.projBbox[2] - grid.projBbox[0]) / grid.width) * ((grid.projBbox[3] - grid.projBbox[1]) / grid.height);
    const aoiMask = validRing(polygon) ? polygonMask(polygon, bbox, grid.width, grid.height) : null;
    const { classes, stats, pv, rawHotspots } = await this.compareFn(sa, sb, pixelArea, thresholds, grid.width, grid.height, { width: grid.width, ...(aoiMask ? { aoiMask } : {}), ...(C ? { confirm: C.bands } : {}), ...(D ? { earlier: D.bands } : {}) });
    check();
    onProgress('done', 1);
    return {
      bbox, provider: provider.name, providerId: provider.id, grid,
      width: grid.width, height: grid.height, confirmDate: C?.date || null, earlierDate: D?.date || null,
      before: { ...sceneInfo(before, provider), clearPct: A.clear }, after: { ...sceneInfo(after, provider), clearPct: B.clear },
      beforeBands: sa, afterBands: sb, classes, pv, stats, rawHotspots, thresholds, polygon: aoiMask ? polygon : null,
      alternatives: { before: a.items.length, after: b.items.length },
    };
  }

  /**
   * Radar (Sentinel-1 RTC) change analysis; sees through cloud.
   * opts: { bbox, polygon, beforeDate, afterDate, windowDays, thresholdDb, onProgress, signal }
   */
  async analyzeRadar(opts) {
    const { bbox, polygon = null, beforeDate, afterDate, windowDays: asked = 12, thresholdDb = 3.5, passes = 3, onProgress = () => {}, signal } = opts;
    const check = () => { if (signal?.aborted) throw new CancelledError(); };
    const windowDays = Math.max(asked, 20); // the satellite returns every 12 days: wide enough for three passes
    onProgress('search', 0.05);
    const a = await this.stac.search(bbox, dateWindow(beforeDate, windowDays), 100, beforeDate, ['s1']);
    check();
    if (!a.items.length) throw codeError('noBefore');
    const b = await this.stac.search(bbox, dateWindow(afterDate, windowDays), 100, afterDate, ['s1']);
    check();
    if (!b.items.length) throw codeError('noAfter');
    // Passes must share orbit and direction. Take the orbit with the most passes on both sides, nearest dates first.
    let as = [], bs = [];
    for (const cand of a.items.slice(0, 8)) {
      const same = (it) => sameOrbit(cand, it) && itemEpsg(it) === itemEpsg(cand);
      const x = a.items.filter(same).slice(0, passes), y = b.items.filter((it) => same(it) && !x.some((k) => k.id === it.id)).slice(0, passes);
      if (Math.min(x.length, y.length) > Math.min(as.length, bs.length)) { as = x; bs = y; }
    }
    if (!as.length) throw codeError('noOrbitMatch');
    const n = Math.min(as.length, bs.length), before = as[0], after = bs[0];
    as = as.slice(0, n); bs = bs.slice(0, n);
    const provider = a.provider;
    const epsg = itemEpsg(before);
    const grid = this.reader.gridFor(before, bbox, epsg);
    this.reader.signHref = (p, h) => this.stac.signHref(p, h);
    let done = 0;
    const tick = () => { done++; onProgress('read', 0.1 + (0.8 * done) / (4 * n)); check(); };
    const readAll = async (items) => {
      const errs = [];
      const got = (await Promise.all(items.map((it) => this.reader.readRadar(provider, it, grid, tick).catch((e) => { check(); errs.push(e); return null; })))).filter(Boolean); // one unreadable pass is not fatal
      if (!got.length) throw errs[0];
      return got;
    };
    const [pa, pb] = await Promise.all([readAll(as), readAll(bs)]), ra = meanRadar(pa), rb = meanRadar(pb);
    onProgress('compare', 0.92);
    const pixelArea = ((grid.projBbox[2] - grid.projBbox[0]) / grid.width) * ((grid.projBbox[3] - grid.projBbox[1]) / grid.height);
    const aoiMask = validRing(polygon) ? polygonMask(polygon, bbox, grid.width, grid.height) : null;
    const { classes, stats, rawHotspots } = await this.radarFn(ra, rb, pixelArea, thresholdDb, grid.width, grid.height, aoiMask ? { aoiMask } : {});
    check();
    onProgress('done', 1);
    const info = (it) => ({ id: it.id, date: String(it.properties.datetime).slice(0, 10), cloud: null, epsg: itemEpsg(it), orbit: `${it.properties['sat:orbit_state'] || ''} ${it.properties['sat:relative_orbit'] ?? ''}`.trim() });
    return {
      mode: 'radar', bbox, provider: provider.name, providerId: provider.id, grid,
      width: grid.width, height: grid.height, before: { ...info(before), passes: pa.length }, after: { ...info(after), passes: pb.length },
      beforeBands: ra, afterBands: rb, classes, pv: null, stats, rawHotspots, thresholdDb,
      polygon: aoiMask ? polygon : null, alternatives: { before: a.items.length, after: b.items.length },
    };
  }

  /** Scenes with the clearest first (the given order when equally clear), judged by their cloud masks alone. */
  async clearestFirst(provider, items, grid, look = 6) {
    if (!items.length || !this.reader.readClear) return { list: items, best: null };
    // The two nearest first; the others are only downloaded when neither of those is clear.
    const read = (list) => Promise.all(list.map((it) => this.reader.readClear(provider, it, grid).catch(() => null)));
    let few = items.slice(0, 2), c = await read(few);
    if (!c.some((v) => v >= 97) && items.length > 2) { c = [...c, ...await read(items.slice(2, look))]; few = items.slice(0, look); }
    const known = c.filter((v) => v != null), rank = (i) => (c[i] == null ? 1000 : c[i] >= 97 ? 0 : 100 - c[i]);
    return { list: [...few.keys()].sort((x, y) => rank(x) - rank(y) || x - y).map((i) => few[i]), best: known.length ? Math.max(...known) : null };
  }

  /**
   * Clearest usable scene near a date, read on a small grid. For construction timelines.
   * `like` is the first scene returned for the same area: later scenes stay in its projection and catalogue.
   * Returns null when nothing near the date is clear enough.
   */
  async sceneNear({ bbox, date, windowDays = 30, maxCloud = 50, like = null, minClear = 80, floor = 35, maxTries = 3, maxSide = 480, look = 5, signal, onBand = () => {} }) {
    const check = () => { if (signal?.aborted) throw new CancelledError(); };
    const r = await this.stac.search(bbox, dateWindow(date, windowDays), maxCloud, date, like ? [like.providerId] : undefined);
    check();
    const epsg = like?.epsg ?? (r.items[0] && itemEpsg(r.items[0]));
    this.reader.signHref = (pv, h) => this.stac.signHref(pv, h);
    let best = null;
    const same = r.items.filter((x) => itemEpsg(x) === epsg);
    if (!same.length) return null;
    const grid = like?.grid || this.reader.gridFor(same[0], bbox, epsg, maxSide);
    const { list } = await this.clearestFirst(r.provider, same, grid, look);
    check();
    for (const it of list.slice(0, maxTries)) {
      const bands = await this.reader.readScene(r.provider, it, grid, () => { check(); onBand(); });
      const valid = validMask(bands.scl, bands);
      const clear = (valid.reduce((v, x) => v + x, 0) / valid.length) * 100;
      if (!best || clear > best.clear) best = { ...sceneInfo(it, r.provider), providerId: r.provider.id, grid, bands, valid, clear };
      if (clear >= minClear) break;
    }
    return best && best.clear >= floor ? best : null;
  }

  /** Monthly series of mean indices. opts: { bbox, from, to, maxCloud, maxPoints, onPoint, signal } */
  async series(opts) {
    const { bbox, from, to, maxCloud = 40, maxPoints = 12, onPoint = () => {}, signal, frames = false, mode = 'optical' } = opts;
    const months = monthSteps(from, to, maxPoints);
    const out = [];
    const radar = mode === 'radar';
    let epsg = null, providerOrder = radar ? ['s1'] : undefined, first = null;
    const load = async (month) => {
      if (signal?.aborted) throw new CancelledError();
      let point = { month, validPct: 0, ndvi: null, ndbi: null, ndwi: null };
      try {
        const r = await this.stac.search(bbox, monthInterval(month), maxCloud, `${month}-15`, providerOrder);
        providerOrder = [r.provider.id];
        const fits = r.items.filter((it) => (epsg == null || itemEpsg(it) === epsg) && (!radar || !first || sameOrbit(first, it)));
        const zone = fits.length ? epsg ?? itemEpsg(fits[0]) : null, same = fits.filter((it) => itemEpsg(it) === zone);
        const item = radar || !same.length ? same[0]
          : (await this.clearestFirst(r.provider, same, this.reader.gridFor(same[0], bbox, zone), 4)).list[0];
        if (item) {
          epsg = epsg ?? itemEpsg(item);
          first = first || item;
          this.reader.signHref = (p, h) => this.stac.signHref(p, h);
          const grid = this.reader.gridFor(item, bbox, epsg);
          if (radar) {
            const bands = await this.reader.readRadar(r.provider, item, grid);
            point = { month, mode: 'radar', id: item.id, date: String(item.properties.datetime).slice(0, 10), ...radarSummary(bands) };
            if (frames) point.frame = downsampleRgba(radarImage(bands, grid.width, grid.height), grid.width, grid.height, 360);
          } else {
            const bands = await this.reader.readScene(r.provider, item, grid);
            point = { month, ...sceneInfo(item, r.provider), ...sceneSummary(bands) };
            if (frames) point.frame = downsampleRgba(trueColor(bands, grid.width, grid.height), grid.width, grid.height, 360);
          }
        } else {
          point.empty = true;
        }
      } catch (e) {
        if (e instanceof CancelledError) throw e;
        point.error = e.message;
      }
      return point;
    };
    // The first usable month fixes the map zone and orbit; after that three months load at a time, shown in order.
    const next = readAhead(months, load, () => (first ? 3 : 1));
    for (let i = 0; i < months.length; i++) {
      if (signal?.aborted) throw new CancelledError();
      const point = await next(i);
      out.push(point);
      onPoint(point, i, months.length);
    }
    return out;
  }
}

/** Loads list items in order while starting up to `width()` of them early. next(i) → the result of item i. */
export function readAhead(list, load, width) {
  const jobs = new Map();
  return (i) => {
    for (let k = i; k < Math.min(list.length, i + width()); k++) {
      if (!jobs.has(k)) { const p = load(list[k]); p.catch(() => {}); jobs.set(k, p); } // failures surface when their turn comes
    }
    const p = jobs.get(i); jobs.delete(i);
    return p;
  };
}

export function codeError(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}
