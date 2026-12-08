// Orchestration: find scenes, read them on a shared grid, compare, build time series.

import { dateWindow, monthInterval, monthSteps, PROVIDER_ORDER } from './stac.js';
import { itemEpsg, polygonMask, validRing } from './geo.js';
import { analyzePair, sceneSummary, trueColor, downsampleRgba, DEFAULT_THRESHOLDS } from './analysis.js';

export class CancelledError extends Error {
  constructor() { super('Cancelled'); this.name = 'CancelledError'; }
}

export function sceneInfo(item, provider) {
  return {
    id: item.id,
    date: String(item.properties.datetime).slice(0, 10),
    cloud: item.properties[provider.cloudProp],
    epsg: itemEpsg(item),
  };
}

export class Pipeline {
  constructor({ stac, reader, compareFn }) {
    this.stac = stac;
    this.reader = reader;
    // compareFn(before, after, pixelArea, thresholds, width, height) → Promise<{ classes, stats, rawHotspots }>
    this.compareFn = compareFn || (async (...args) => analyzePair(...args));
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
        if (e instanceof CancelledError || e.code) throw e;
        lastErr = e;
      }
    }
    throw lastErr;
  }

  async analyzeWith(opts, order) {
    const { bbox, polygon = null, beforeDate, afterDate, windowDays = 20, maxCloud = 30, thresholds = DEFAULT_THRESHOLDS, onProgress = () => {}, signal } = opts;
    const check = () => { if (signal?.aborted) throw new CancelledError(); };

    onProgress('search', 0.05);
    const a = await this.stac.search(bbox, dateWindow(beforeDate, windowDays), maxCloud, beforeDate, order);
    check();
    if (!a.items.length) throw codeError('noBefore');
    const b = await this.stac.search(bbox, dateWindow(afterDate, windowDays), maxCloud, afterDate, [a.provider.id]);
    check();
    if (!b.items.length) throw codeError('noAfter');

    const before = a.items[0];
    const epsg = itemEpsg(before);
    const after = b.items.find((it) => itemEpsg(it) === epsg) || null;
    if (!after) throw codeError('crsMismatch');
    if (before.id === after.id) throw codeError('sameScene');

    const provider = a.provider;
    const grid = this.reader.gridFor(before, bbox, epsg);
    const sign = (p, h) => this.stac.signHref(p, h);
    this.reader.signHref = sign;

    let done = 0;
    const total = 12;
    const tick = () => { done++; onProgress('read', 0.1 + (0.8 * done) / total); };
    const sa = await this.reader.readScene(provider, before, grid, () => { tick(); check(); });
    const sb = await this.reader.readScene(provider, after, grid, () => { tick(); check(); });

    onProgress('compare', 0.92);
    const pixelArea = ((grid.projBbox[2] - grid.projBbox[0]) / grid.width) * ((grid.projBbox[3] - grid.projBbox[1]) / grid.height);
    const aoiMask = validRing(polygon) ? polygonMask(polygon, bbox, grid.width, grid.height) : null;
    const { classes, stats, pv, rawHotspots } = await this.compareFn(sa, sb, pixelArea, thresholds, grid.width, grid.height, aoiMask ? { aoiMask } : {});
    check();
    onProgress('done', 1);
    return {
      bbox, provider: provider.name, providerId: provider.id, grid,
      width: grid.width, height: grid.height,
      before: sceneInfo(before, provider), after: sceneInfo(after, provider),
      beforeBands: sa, afterBands: sb, classes, pv, stats, rawHotspots, thresholds, polygon: aoiMask ? polygon : null,
      alternatives: { before: a.items.length, after: b.items.length },
    };
  }

  /** Monthly series of mean indices. opts: { bbox, from, to, maxCloud, maxPoints, onPoint, signal } */
  async series(opts) {
    const { bbox, from, to, maxCloud = 40, maxPoints = 12, onPoint = () => {}, signal, frames = false } = opts;
    const months = monthSteps(from, to, maxPoints);
    const out = [];
    let epsg = null, providerOrder;
    for (let i = 0; i < months.length; i++) {
      if (signal?.aborted) throw new CancelledError();
      const month = months[i];
      let point = { month, validPct: 0, ndvi: null, ndbi: null, ndwi: null };
      try {
        const r = await this.stac.search(bbox, monthInterval(month), maxCloud, `${month}-15`, providerOrder);
        providerOrder = [r.provider.id];
        const item = r.items.find((it) => epsg == null || itemEpsg(it) === epsg);
        if (item) {
          epsg = epsg ?? itemEpsg(item);
          this.reader.signHref = (p, h) => this.stac.signHref(p, h);
          const grid = this.reader.gridFor(item, bbox, epsg);
          const bands = await this.reader.readScene(r.provider, item, grid);
          point = { month, ...sceneInfo(item, r.provider), ...sceneSummary(bands) };
          if (frames) point.frame = downsampleRgba(trueColor(bands, grid.width, grid.height), grid.width, grid.height, 360);
        } else {
          point.empty = true;
        }
      } catch (e) {
        if (e instanceof CancelledError) throw e;
        point.error = e.message;
      }
      out.push(point);
      onPoint(point, i, months.length);
    }
    return out;
  }
}

export function codeError(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}
