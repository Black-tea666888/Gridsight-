// Geometry helpers: bounding boxes, UTM projection strings, raster windows.

export const MAX_SIDE_KM = 20;

/** Square bbox [west, south, east, north] centred on lat/lon with side in km. */
export function bboxFromCenter(lat, lon, sideKm) {
  const half = sideKm / 2;
  const dLat = half / 110.574;
  const dLon = half / (111.32 * Math.cos((lat * Math.PI) / 180));
  return [round6(lon - dLon), round6(lat - dLat), round6(lon + dLon), round6(lat + dLat)];
}

export function bboxCenter(b) {
  return { lat: (b[1] + b[3]) / 2, lon: (b[0] + b[2]) / 2 };
}

/** Approximate width/height of a lon/lat bbox in km. */
export function bboxSizeKm(b) {
  const { lat } = bboxCenter(b);
  return {
    w: (b[2] - b[0]) * 111.32 * Math.cos((lat * Math.PI) / 180),
    h: (b[3] - b[1]) * 110.574,
  };
}

export function bboxAreaHa(b) {
  const s = bboxSizeKm(b);
  return s.w * s.h * 100;
}

export function validBbox(b) {
  if (!Array.isArray(b) || b.length !== 4 || b.some((v) => !Number.isFinite(v))) return false;
  if (b[0] >= b[2] || b[1] >= b[3]) return false;
  if (b[1] < -85 || b[3] > 85 || b[0] < -180 || b[2] > 180) return false;
  const s = bboxSizeKm(b);
  return s.w <= MAX_SIDE_KM * 1.01 && s.h <= MAX_SIDE_KM * 1.01;
}

export function bboxToPolygon(b) {
  return [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]];
}

/** Read the EPSG code from a STAC item (supports proj:epsg and proj:code). */
export function itemEpsg(item) {
  const p = item.properties || {};
  if (Number.isInteger(p['proj:epsg'])) return p['proj:epsg'];
  const code = p['proj:code'];
  if (typeof code === 'string' && /^EPSG:\d+$/.test(code)) return Number(code.slice(5));
  return null;
}

/** proj4 definition string for a WGS84 UTM EPSG code (326xx north, 327xx south). */
export function utmProjString(epsg) {
  if (epsg >= 32601 && epsg <= 32660) return `+proj=utm +zone=${epsg - 32600} +datum=WGS84 +units=m +no_defs`;
  if (epsg >= 32701 && epsg <= 32760) return `+proj=utm +zone=${epsg - 32700} +south +datum=WGS84 +units=m +no_defs`;
  throw new Error(`Unsupported CRS EPSG:${epsg}`);
}

/** Project a lon/lat bbox to an enclosing bbox in the target CRS using the given forward function. */
export function projectBbox(b, forward) {
  const pts = [
    [b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]],
    [(b[0] + b[2]) / 2, b[1]], [(b[0] + b[2]) / 2, b[3]],
  ].map(forward);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * Pixel window [x0, y0, x1, y1] for a projected bbox inside an image with the given
 * origin (top-left) and resolution [resX, resY] (resY negative for north-up rasters).
 * Returns null when there is no overlap.
 */
export function pixelWindow(projBbox, origin, resolution, width, height) {
  const [resX, resY] = resolution;
  const ax = (projBbox[0] - origin[0]) / resX;
  const bx = (projBbox[2] - origin[0]) / resX;
  const ay = (projBbox[3] - origin[1]) / resY;
  const by = (projBbox[1] - origin[1]) / resY;
  const x0 = clamp(Math.floor(Math.min(ax, bx)), 0, width);
  const x1 = clamp(Math.ceil(Math.max(ax, bx)), 0, width);
  const y0 = clamp(Math.floor(Math.min(ay, by)), 0, height);
  const y1 = clamp(Math.ceil(Math.max(ay, by)), 0, height);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return [x0, y0, x1, y1];
}

/** Output grid size for a projected bbox at a target pixel size, capped at maxSide pixels. */
export function gridSize(projBbox, pixelM, maxSide = 1000) {
  let w = Math.max(1, Math.round((projBbox[2] - projBbox[0]) / pixelM));
  let h = Math.max(1, Math.round((projBbox[3] - projBbox[1]) / pixelM));
  const s = Math.max(w, h);
  if (s > maxSide) {
    w = Math.max(1, Math.round((w * maxSide) / s));
    h = Math.max(1, Math.round((h * maxSide) / s));
  }
  return { width: w, height: h, pixelM: (projBbox[2] - projBbox[0]) / w };
}

export function parseBboxString(s) {
  const parts = String(s).split(/[\s,;]+/).filter(Boolean).map(Number);
  return parts.length === 4 && parts.every(Number.isFinite) ? parts : null;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

/** Point-in-polygon (ray casting) for [lon, lat] rings. */
export function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Rasterize a polygon ring onto the analysis grid (linear lon/lat mapping over bbox). 1 = inside. */
export function polygonMask(ring, bbox, width, height) {
  const m = new Uint8Array(width * height);
  const dx = (bbox[2] - bbox[0]) / width, dy = (bbox[3] - bbox[1]) / height;
  for (let y = 0; y < height; y++) {
    const lat = bbox[3] - (y + 0.5) * dy;
    for (let x = 0; x < width; x++) if (pointInRing(bbox[0] + (x + 0.5) * dx, lat, ring)) m[y * width + x] = 1;
  }
  return m;
}

/** Bounding box of a polygon ring. */
export function ringBbox(ring) {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => Math.round(v * 1e6) / 1e6);
}

/** Valid polygon: at least 3 distinct points, finite, bbox within limits. */
export function validRing(ring) {
  if (!Array.isArray(ring) || ring.length < 3 || ring.length > 200) return false;
  if (ring.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) return false;
  return validBbox(ringBbox(ring));
}

/** Polygon area in hectares (spherical approximation, small areas). */
export function ringAreaHa(ring) {
  const lat0 = (ring.reduce((s, p) => s + p[1], 0) / ring.length) * Math.PI / 180;
  const kx = 111.32 * Math.cos(lat0), ky = 110.574;
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * kx * ring[i][1] * ky - ring[i][0] * kx * ring[j][1] * ky;
  return Math.abs(a / 2) * 100;
}

/** Search results (Nominatim) as separate places: a short label each, and nothing closer than `minKm` to an earlier one. */
export function distinctPlaces(results, minKm = 0.8) {
  const out = [];
  for (const r of results) {
    const lat = Number(r.lat), lon = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const km = (p) => Math.hypot((p.lat - lat) * 111.3, (p.lon - lon) * 111.3 * Math.cos((lat * Math.PI) / 180));
    if (out.some((p) => km(p) < minKm)) continue;
    const parts = String(r.display_name || '').split(',').map((x) => x.trim()).filter((x) => x && !/^[\d-]+$/.test(x));
    const label = parts.length > 3 ? [parts[0], ...parts.slice(-3, -1)] : parts;
    out.push({ lat, lon, label: [...new Set(label)].join(', ') || `${lat.toFixed(3)}, ${lon.toFixed(3)}` });
  }
  return out;
}

/** Type-ahead results (Photon features) for a query: no repeats, and for Chinese or Japanese only names that hold every typed character. */
export function rankSuggestions(features, q, limit = 5) {
  const plain = (s) => String(s).toLowerCase().replace(/臺/g, '台'), cjk = [...new Set(plain(q).match(/[\u3040-\u30ff\u3400-\u9fff]/g) || [])];
  const out = [];
  for (const f of features) {
    const p = f.properties || {}, [lon, lat] = f.geometry?.coordinates || [];
    const detail = [p.district, p.city, p.state, p.country].filter((v, i, all) => v && v !== p.name && all.indexOf(v) === i).slice(-3).join(', '), name = p.name || detail;
    if (!name || !Number.isFinite(lat)) continue;
    const text = plain(name + detail);
    if (!cjk.every((c) => text.includes(c))) continue;
    if (out.some((o) => plain(o.name) === plain(name) && (o.detail === detail || Math.hypot(o.lat - lat, o.lon - lon) < 0.02))) continue;
    out.push({ name, detail, label: [p.name, p.country].filter(Boolean).join(', ') || name, lat, lon });
  }
  const starts = (o) => (plain(o.name).startsWith(plain(q)) ? 0 : 1);
  return out.map((o, i) => [starts(o), i, o]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).slice(0, limit).map((x) => x[2]);
}
