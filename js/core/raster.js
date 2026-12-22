// Read Sentinel-2 Cloud-Optimized GeoTIFF windows straight from the browser.
// Dependencies (GeoTIFF, proj4) are injected so the logic stays testable.

import { itemEpsg, utmProjString, projectBbox, pixelWindow, gridSize } from './geo.js';
import { scaleOffset } from './stac.js';

const BAND_KEYS = ['blue', 'green', 'red', 'nir', 'swir'];

export class RasterReader {
  constructor({ GeoTIFF, proj4, signHref, maxSide = 800, pixelM = 10 }) {
    this.GeoTIFF = GeoTIFF;
    this.proj4 = proj4;
    this.signHref = signHref || ((p, h) => h);
    this.maxSide = maxSide;
    this.pixelM = pixelM;
    this.cache = new Map();
  }

  /** Projected grid for an item: same CRS as the item, enclosing the lon/lat bbox. */
  gridFor(item, bbox, epsgOverride) {
    const epsg = epsgOverride || itemEpsg(item);
    if (!epsg) throw new Error('Scene has no projection information');
    const def = utmProjString(epsg);
    const fwd = (p) => this.proj4('EPSG:4326', def, p);
    const pb = projectBbox(bbox, fwd);
    const g = gridSize(pb, this.pixelM, this.maxSide);
    return { epsg, projBbox: pb, ...g };
  }

  async openImage(href, outPixelM) {
    let tiff = this.cache.get(href);
    if (!tiff) {
      tiff = await this.GeoTIFF.fromUrl(href, { allowFullFile: true });
      this.cache.set(href, tiff);
      if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value);
    }
    const base = await tiff.getImage(0);
    const baseRes = Math.abs(base.getResolution()[0]);
    const count = await tiff.getImageCount();
    // Pick the coarsest overview whose resolution still beats the output grid.
    let chosen = base, chosenRes = baseRes;
    for (let i = 1; i < count; i++) {
      const img = await tiff.getImage(i);
      const res = baseRes * (base.getWidth() / img.getWidth());
      if (res <= outPixelM * 1.01) { chosen = img; chosenRes = res; }
    }
    return { image: chosen, origin: base.getOrigin(), res: [chosenRes, -chosenRes] };
  }

  async readAsset(provider, item, key, grid, resample) {
    const asset = item.assets[provider.bands[key]];
    if (!asset) throw new Error(`Scene is missing band ${key}`);
    const href = await this.signHref(provider, asset.href);
    const { image, origin, res } = await this.openImage(href, grid.pixelM);
    const win = pixelWindow(grid.projBbox, origin, res, image.getWidth(), image.getHeight());
    if (!win) throw new Error('Area is outside the scene footprint');
    const [data] = await image.readRasters({
      window: win, width: grid.width, height: grid.height,
      resampleMethod: resample, interleave: false, fillValue: 0,
    });
    return { data, asset };
  }

  /** Read Sentinel-1 RTC VV/VH backscatter (linear power, float32) on the grid. */
  async readRadar(provider, item, grid, onBand) {
    const out = { width: grid.width, height: grid.height };
    for (const key of ['vv', 'vh']) {
      const { data } = await this.readAsset(provider, item, key, grid, 'bilinear');
      out[key] = Float32Array.from(data, (v) => (Number.isFinite(v) && v > 0 ? v : 0));
      onBand?.(key);
    }
    return out;
  }

  /**
   * Read all bands for a scene on the grid. Returns reflectance Float32Arrays plus SCL and a
   * raw0 flag array (1 where the source pixel was no data).
   */
  async readScene(provider, item, grid, onBand) {
    const key = `${provider.id}|${item.id}|${grid.projBbox.join()}|${grid.width}x${grid.height}`;
    const kept = this.keepScenes?.get(key);
    if (kept) { onBand?.('kept'); return kept; }
    const out = await this.readSceneBands(provider, item, grid, onBand);
    this.keepScenes?.set(key, out);
    return out;
  }

  async readSceneBands(provider, item, grid, onBand) {
    const out = { width: grid.width, height: grid.height };
    const n = grid.width * grid.height;
    out.raw0 = new Uint8Array(n);
    for (const key of BAND_KEYS) {
      const { data, asset } = await this.readAsset(provider, item, key, grid, 'bilinear');
      const { scale, offset } = scaleOffset(item, asset);
      const f = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        if (data[i] === 0) out.raw0[i] = 1;
        f[i] = data[i] * scale + offset;
      }
      out[key] = f;
      onBand?.(key);
    }
    try {
      const { data } = await this.readAsset(provider, item, 'scl', grid, 'nearest');
      out.scl = Uint8Array.from(data);
    } catch {
      out.scl = null; // SCL optional: fall back to no cloud mask
    }
    onBand?.('scl');
    return out;
  }
}
