// Scene availability timeline: which clear scenes exist for an area, and snapping picks to them.

/** Collapse catalogue items to one entry per day (lowest cloud). */
export function dedupeScenes(features, cloudProp = 'eo:cloud_cover') {
  const byDay = new Map();
  for (const f of features || []) {
    const date = String(f?.properties?.datetime || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const cloud = Number(f.properties[cloudProp] ?? 0);
    const prev = byDay.get(date);
    if (!prev || cloud < prev.cloud) byDay.set(date, { date, cloud, id: f.id, count: (prev?.count || 0) + 1 });
    else prev.count++;
  }
  return [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export const dayNum = (s) => Date.parse(`${s}T00:00:00Z`) / 864e5;

/** Nearest scene to a date whose cloud is at most maxCloud; null if none. */
export function nearestScene(scenes, date, maxCloud = 100) {
  const d = dayNum(date);
  let best = null, bd = Infinity;
  for (const s of scenes) {
    if (s.cloud > maxCloud) continue;
    const dd = Math.abs(dayNum(s.date) - d);
    if (dd < bd) { bd = dd; best = s; }
  }
  return best;
}

/** Fraction (0..1) of a date between from and to. */
export function datePos(date, from, to) {
  const a = dayNum(from), b = dayNum(to);
  return b > a ? Math.min(1, Math.max(0, (dayNum(date) - a) / (b - a))) : 0;
}

/** Inverse of datePos: date string at fraction p. */
export function posDate(p, from, to) {
  const a = dayNum(from), b = dayNum(to);
  return new Date((a + (b - a) * Math.min(1, Math.max(0, p))) * 864e5).toISOString().slice(0, 10);
}

/** Year ticks between two dates. */
export function yearTicks(from, to) {
  const out = [];
  if (!from || !to) return out;
  for (let y = Number(from.slice(0, 4)) + 1; y <= Number(to.slice(0, 4)); y++) out.push(`${y}-01-01`);
  return out;
}
