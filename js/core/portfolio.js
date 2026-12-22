// Working with large site lists: default baselines, sorting, map clusters.
// Pure functions.

import { bboxAreaHa } from './geo.js';
import { lastCheck, levelOf } from './fleet.js';

/** Same calendar day one year earlier: compares like season with like season. */
export function defaultBaseline(todayYmd) {
  const [y, m, d] = todayYmd.split('-');
  return `${Number(y) - 1}-${m}-${m === '02' && d === '29' ? '28' : d}`;
}

/** The date a site is compared against, whatever is missing on the record. */
export function baselineFor(site, todayYmd) {
  return site.baselineDate || site.history?.[0]?.before || defaultBaseline(todayYmd);
}

export const SORTS = ['priority', 'change', 'infra', 'name', 'area'];

/** Sort a list that is already in priority order (see fleetOrder). */
export function sortSites(sites, sort = 'priority') {
  const out = [...sites];
  if (sort === 'name') return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const v = {
    change: (s) => levelOf(lastCheck(s)) ?? -1,
    infra: (s) => lastCheck(s)?.infraHa ?? lastCheck(s)?.changedHa ?? -1,
    area: (s) => bboxAreaHa(s.bbox),
  }[sort];
  return v ? out.sort((a, b) => v(b) - v(a)) : out;
}

/** Greedy pixel clustering. points: [{ x, y, ...}] → [{ x, y, items }]. */
export function clusterPoints(points, radius = 34) {
  const cells = new Map(), out = [];
  for (const p of points) {
    const cx = Math.floor(p.x / radius), cy = Math.floor(p.y / radius);
    let hit = null, best = radius;
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
      for (const c of cells.get(`${i},${j}`) || []) {
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < best) { best = d; hit = c; }
      }
    }
    if (hit) { hit.items.push(p); continue; }
    const c = { x: p.x, y: p.y, items: [p] };
    const key = `${cx},${cy}`;
    if (cells.has(key)) cells.get(key).push(c); else cells.set(key, [c]);
    out.push(c);
  }
  return out;
}

/** Most urgent status in a group. */
export function worstStatus(list) {
  return ['alert', 'due', 'new', 'ok'].find((s) => list.includes(s)) || 'ok';
}
