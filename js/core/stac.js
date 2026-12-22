// STAC search against free public Sentinel-2 L2A catalogues, with provider fallback.

export const PROVIDERS = {
  earthsearch: {
    id: 'earthsearch',
    name: 'Element 84 Earth Search (AWS)',
    searchUrl: 'https://earth-search.aws.element84.com/v1/search',
    collection: 'sentinel-2-l2a',
    cloudProp: 'eo:cloud_cover',
    bands: { blue: 'blue', green: 'green', red: 'red', nir: 'nir', swir: 'swir16', scl: 'scl' },
    sign: null,
  },
  planetary: {
    id: 'planetary',
    name: 'Microsoft Planetary Computer',
    searchUrl: 'https://planetarycomputer.microsoft.com/api/stac/v1/search',
    collection: 'sentinel-2-l2a',
    cloudProp: 'eo:cloud_cover',
    bands: { blue: 'B02', green: 'B03', red: 'B04', nir: 'B08', swir: 'B11', scl: 'SCL' },
    tokenUrl: 'https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-2-l2a',
    sign: 'sas',
  },
};

PROVIDERS.s1 = {
  id: 's1',
  name: 'Microsoft Planetary Computer (Sentinel-1 RTC radar)',
  searchUrl: 'https://planetarycomputer.microsoft.com/api/stac/v1/search',
  collection: 'sentinel-1-rtc',
  cloudProp: null,
  bands: { vv: 'vv', vh: 'vh' },
  tokenUrl: 'https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-1-rtc',
  sign: 'sas',
};

export const PROVIDER_ORDER = ['earthsearch', 'planetary'];

/** Radar scenes are only comparable on the same relative orbit and pass direction. */
export function sameOrbit(a, b) {
  const pa = a.properties || {}, pb = b.properties || {};
  return pa['sat:relative_orbit'] === pb['sat:relative_orbit'] && pa['sat:orbit_state'] === pb['sat:orbit_state'];
}

/** Date-only string (YYYY-MM-DD) for a local Date. */
export function ymd(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Window of +/- days around a date string, as a STAC datetime interval. */
export function dateWindow(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const a = new Date(Date.UTC(y, m - 1, d - days));
  const b = new Date(Date.UTC(y, m - 1, d + days, 23, 59, 59));
  return `${a.toISOString().slice(0, 19)}Z/${b.toISOString().slice(0, 19)}Z`;
}

/** Month starts between two YYYY-MM-DD dates inclusive, at most `max` entries (evenly thinned). */
export function monthSteps(fromStr, toStr, max = 12) {
  const [fy, fm] = fromStr.split('-').map(Number);
  const [ty, tm] = toStr.split('-').map(Number);
  const out = [];
  let y = fy, m = fm;
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    if (out.length > 600) break;
  }
  if (out.length <= max) return out;
  const step = (out.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => out[Math.round(i * step)]);
}

export function monthInterval(ym) {
  const [y, m] = ym.split('-').map(Number);
  const a = new Date(Date.UTC(y, m - 1, 1));
  const b = new Date(Date.UTC(y, m, 0, 23, 59, 59));
  return `${a.toISOString().slice(0, 19)}Z/${b.toISOString().slice(0, 19)}Z`;
}

export function buildSearchBody(provider, bbox, datetime, maxCloud, limit = 50) {
  const body = { collections: [provider.collection], bbox, datetime, limit };
  if (provider.cloudProp) body.query = { [provider.cloudProp]: { lte: maxCloud } };
  return body;
}

/** Fraction of the AOI covered by the item's bbox (0..1). */
export function coverage(item, bbox) {
  const ib = item.bbox;
  if (!ib) return 1;
  // A scene bbox that crosses the antimeridian (west > east) is two pieces: west…180 and −180…east.
  if (ib[0] > ib[2]) return Math.min(1, coverage({ bbox: [ib[0], ib[1], 180, ib[3]] }, bbox) + coverage({ bbox: [-180, ib[1], ib[2], ib[3]] }, bbox));
  const w = Math.max(0, Math.min(ib[2], bbox[2]) - Math.max(ib[0], bbox[0]));
  const h = Math.max(0, Math.min(ib[3], bbox[3]) - Math.max(ib[1], bbox[1]));
  return (w * h) / ((bbox[2] - bbox[0]) * (bbox[3] - bbox[1]));
}

/**
 * Rank candidate scenes: full AOI coverage first, then lowest cloud, then closest to target date.
 */
export function rankItems(items, bbox, provider, targetDate) {
  const t = targetDate ? Date.parse(`${targetDate}T12:00:00Z`) : null;
  return items
    .filter((it) => coverage(it, bbox) > 0.5)
    .map((it) => ({
      it,
      cov: coverage(it, bbox),
      cloud: provider.cloudProp ? Number(it.properties?.[provider.cloudProp] ?? 100) : 0,
      dt: t == null ? 0 : Math.abs(Date.parse(it.properties.datetime) - t) / 864e5,
    }))
    .sort((a, b) => (b.cov >= 0.99) - (a.cov >= 0.99) || a.cloud - b.cloud || a.dt - b.dt)
    .map((r) => r.it);
}

/** Reflectance scale/offset for an asset, honouring raster:bands and processing baseline >= 04.00. */
export function scaleOffset(item, asset) {
  // Earth Search lists offset -0.1 even for files it has already corrected; the flag tells which.
  // Checked on real scenes (2026-12-22): the same acquisition reads 1000 lower there than on Planetary Computer.
  if (item.properties?.['earthsearch:boa_offset_applied'] === true) return { scale: asset?.['raster:bands']?.[0]?.scale ?? 1e-4, offset: 0 };
  const rb = asset?.['raster:bands']?.[0];
  if (rb && (rb.scale != null || rb.offset != null)) {
    return { scale: rb.scale ?? 1e-4, offset: rb.offset ?? 0 };
  }
  const pb = parseFloat(item.properties?.['s2:processing_baseline'] ?? '0');
  return { scale: 1e-4, offset: pb >= 4 ? -0.1 : 0 };
}

/** AbortSignal that fires after ms (undefined where unsupported). */
export function timeoutSignal(ms) {
  return typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
}

/** Retry transient failures (5xx, 429) with short backoff. */
export async function withRetry(fn, tries = 3, delayMs = 800) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (!e.retryable || i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
}

export class StacClient {
  constructor(fetchImpl = (...a) => fetch(...a)) {
    this.fetch = fetchImpl;
    this.tokens = {};
    this.lastProvider = null;
  }

  async search(bbox, datetime, maxCloud, targetDate, order = PROVIDER_ORDER) {
    const errors = [];
    for (const id of order) {
      const provider = PROVIDERS[id];
      try {
        const json = await withRetry(async () => {
          const res = await this.fetch(provider.searchUrl, {
            signal: timeoutSignal(25000),
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildSearchBody(provider, bbox, datetime, maxCloud)),
          });
          if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { retryable: res.status >= 500 || res.status === 429 });
          return res.json();
        });
        const items = rankItems(json.features || [], bbox, provider, targetDate);
        this.lastProvider = provider;
        return { provider, items };
      } catch (e) {
        errors.push(`${provider.name}: ${e.message}`);
      }
    }
    throw new Error(`All catalogues failed — ${errors.join('; ')}`);
  }

  /**
   * Planetary Computer blobs need a SAS token. Tokens are issued per storage account and container
   * (the account/container form works for every collection); the per-href sign endpoint is the fallback.
   */
  /**
   * List scenes (id, date, cloud only) for an area and period, following up to `pages` result pages.
   * Uses the STAC fields extension so responses stay small.
   */
  async listScenes(bbox, from, to, providerId = 'earthsearch', pages = 4) {
    const provider = PROVIDERS[providerId];
    let body = {
      collections: [provider.collection], bbox, limit: 500,
      datetime: `${from}T00:00:00Z/${to}T23:59:59Z`,
      fields: { include: ['id', 'properties.datetime', `properties.${provider.cloudProp || 'datetime'}`], exclude: ['assets', 'links', 'geometry'] },
    };
    const all = [];
    for (let p = 0; p < pages && body; p++) {
      const j = await withRetry(async () => {
        const res = await this.fetch(provider.searchUrl, { signal: timeoutSignal(25000), method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { retryable: res.status >= 500 || res.status === 429 });
        return res.json();
      });
      all.push(...(j.features || []));
      const next = (j.links || []).find((l) => l.rel === 'next');
      body = next && next.body ? { ...body, ...next.body } : null;
    }
    return { provider, features: all };
  }

  async signHref(provider, href) {
    if (provider.sign !== 'sas') return href;
    const m = /^https:\/\/([a-z0-9]+)\.blob\.core\.windows\.net\/([^/?]+)\//.exec(href);
    const key = m ? `${m[1]}/${m[2]}` : provider.id;
    const cached = this.tokens[key];
    if (cached && cached.expires > Date.now() + 60e3) return href + (href.includes('?') ? '&' : '?') + cached.token;
    const get = async (url) => withRetry(async () => {
      const res = await this.fetch(url, { signal: timeoutSignal(15000) });
      if (!res.ok) throw Object.assign(new Error(`Token HTTP ${res.status}`), { retryable: res.status >= 500 || res.status === 429 });
      return res.json();
    }, 3, 1000);
    const base = 'https://planetarycomputer.microsoft.com/api/sas/v1';
    try {
      const j = await get(m ? `${base}/token/${m[1]}/${m[2]}` : provider.tokenUrl);
      this.tokens[key] = { token: j.token, expires: Date.parse(j['msft:expiry'] || '') || Date.now() + 30 * 60e3 };
      return href + (href.includes('?') ? '&' : '?') + j.token;
    } catch (first) {
      try {
        const j = await get(`${base}/sign?href=${encodeURIComponent(href)}`);
        if (j.href) return j.href;
        throw first;
      } catch (e) {
        throw Object.assign(new Error(`Token: ${e.message}`), { code: 'serviceDown', service: provider.name });
      }
    }
  }
}
