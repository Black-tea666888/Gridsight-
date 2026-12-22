// Fleet (portfolio) metrics for monitored energy sites. Pure functions.

import { dueSites } from './store.js';
import { bboxToPolygon } from './geo.js';

/** Utility-scale ground-mount PV packs roughly 0.4–0.7 MW per hectare of array footprint. */
export const MW_PER_HA = { lo: 0.4, mid: 0.55, hi: 0.7 };

export function capacityMw(pvHa) {
  const ha = Math.max(0, Number(pvHa) || 0);
  return { lo: ha * MW_PER_HA.lo, mid: ha * MW_PER_HA.mid, hi: ha * MW_PER_HA.hi };
}

export function lastCheck(site) {
  return site.history.length ? site.history[site.history.length - 1] : null;
}

/** What thresholds and charts follow: share of the area newly built; radar and old checks have only total change. */
export const levelOf = (h) => h?.builtPct ?? h?.changedPct;
export const levelName = (h) => (h?.builtPct != null ? 'builtShare' : 'changed');

export function siteStatus(site, due) {
  if (!lastCheck(site)) return 'new';
  if (site.alert) return 'alert';
  return due ? 'due' : 'ok';
}

/** Portfolio KPIs from each site's latest check. */
export function fleetKpis(sites, now = Date.now(), dueDays = 7) {
  const due = new Set(dueSites(sites, dueDays, now).map((s) => s.id));
  let infraHa = 0, newPvHa = 0, checked = 0;
  for (const s of sites) {
    const c = lastCheck(s);
    if (!c) continue;
    checked++;
    infraHa += Number(c.infraHa ?? c.changedHa ?? 0) || 0;
    if (s.type === 'solar') newPvHa += Number(c.newPvHa ?? 0) || 0; // elsewhere dark roofs pass for panels
  }
  return {
    count: sites.length,
    checked,
    alerts: sites.filter((s) => s.alert).length,
    due: sites.filter((s) => due.has(s.id)).length,
    infraHa,
    newPvHa,
    mw: capacityMw(newPvHa),
    statuses: Object.fromEntries(sites.map((s) => [s.id, siteStatus(s, due.has(s.id))])),
  };
}

/** Sort for the fleet table: alerts, then due/new, then by most recent change. */
export function fleetOrder(sites, kpis) {
  const rank = { alert: 0, due: 1, new: 2, ok: 3 };
  return [...sites].sort((a, b) => (rank[kpis.statuses[a.id]] - rank[kpis.statuses[b.id]])
    || ((levelOf(lastCheck(b)) ?? -1) - (levelOf(lastCheck(a)) ?? -1))
    || a.name.localeCompare(b.name));
}

/** Newest checks across all sites, for the activity feed. */
export function activityFeed(sites, n = 8) {
  const rows = [];
  for (const s of sites) for (const h of s.history) if (h.checkedAt) rows.push({ site: s, check: h });
  return rows.sort((a, b) => (a.check.checkedAt < b.check.checkedAt ? 1 : -1)).slice(0, n);
}

/** Due sites in check order: never-checked first, then the longest since their last check. */
export function checkQueue(sites, { days = 7, now = Date.now(), limit = Infinity } = {}) {
  const when = (s) => (s.lastCheckedAt ? Date.parse(s.lastCheckedAt) || 0 : 0);
  return dueSites(sites, days, now).sort((a, b) => when(a) - when(b)).slice(0, limit);
}

/**
 * Run site checks one at a time. `check(site)` resolves to { ok, alert }.
 * Stops when `signal` aborts (the check in flight is not counted) or after `maxFails`
 * failures in a row, which usually means the connection or a data service is down.
 * Returns { total, done, failed, alerts, left, stopped: null | 'user' | 'failures' }.
 */
export async function runChecks(list, check, { signal, maxFails = 3, onProgress } = {}) {
  const r = { total: list.length, done: 0, failed: 0, alerts: 0, left: 0, stopped: null };
  let streak = 0;
  for (let i = 0; i < list.length; i++) {
    if (signal?.aborted) { r.stopped = 'user'; break; }
    onProgress?.(i, list.length, list[i]);
    let res;
    try { res = await check(list[i]); } catch { res = { ok: false }; }
    if (signal?.aborted) { r.stopped = 'user'; break; }
    if (res?.ok) { r.done++; streak = 0; if (res.alert) r.alerts++; continue; }
    r.failed++;
    if (++streak >= maxFails && i < list.length - 1) { r.stopped = 'failures'; break; }
  }
  r.left = r.total - r.done - r.failed;
  return r;
}

const r6 = (v) => Math.round(Number(v) * 1e6) / 1e6;
const r2 = (v) => (v == null || !Number.isFinite(Number(v)) ? '' : Math.round(Number(v) * 100) / 100);

/**
 * One row per site for spreadsheets: location (centre and bounds), status and the latest check.
 * Column names match what the importer reads, so the file can be imported again.
 */
export function fleetRows(sites, kpis) {
  return sites.map((s) => {
    const c = lastCheck(s), b = s.bbox;
    const pv = s.type === 'solar' ? Number(c?.newPvHa ?? 0) || 0 : 0, mw = capacityMw(pv);
    return {
      name: s.name, type: s.type, status: kpis?.statuses?.[s.id] || siteStatus(s, false), mode: s.mode,
      latitude: r6((b[1] + b[3]) / 2), longitude: r6((b[0] + b[2]) / 2),
      west: r6(b[0]), south: r6(b[1]), east: r6(b[2]), north: r6(b[3]),
      threshold: s.threshold, baseline_date: s.baselineDate || '',
      last_check: s.lastCheckedAt ? String(s.lastCheckedAt).slice(0, 10) : '',
      before_date: c?.before || '', after_date: c?.after || '',
      built_pct: r2(c?.builtPct), changed_pct: r2(c?.changedPct), changed_ha: r2(c?.changedHa), infrastructure_ha: r2(c?.infraHa ?? c?.changedHa),
      new_pv_ha: c ? r2(pv) : '', est_new_mw_low: c ? r2(mw.lo) : '', est_new_mw_high: c ? r2(mw.hi) : '',
      checks: s.history.length, notes: s.notes || '',
    };
  });
}

/** The fleet as GeoJSON: each site's outline (drawn polygon, else its box) with the same properties as fleetRows. */
export function fleetGeoJson(sites, kpis) {
  const rows = fleetRows(sites, kpis);
  return {
    type: 'FeatureCollection',
    features: sites.map((s, i) => {
      const ring = s.polygon ? [...s.polygon.map((p) => [r6(p[0]), r6(p[1])]), [r6(s.polygon[0][0]), r6(s.polygon[0][1])]] : bboxToPolygon(s.bbox.map(r6))[0];
      const { latitude, longitude, west, south, east, north, ...props } = rows[i];
      return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { ...props, bbox: [west, south, east, north] } };
    }),
  };
}

/** Statuses offered as fleet filters, in display order. */
export const STATUS_FILTERS = ['alert', 'due', 'new', 'ok'];

/** How many sites have each status, plus 'all'. */
export function statusCounts(sites, kpis) {
  const out = { all: sites.length, alert: 0, due: 0, new: 0, ok: 0 };
  for (const s of sites) out[kpis.statuses[s.id]]++;
  return out;
}

/**
 * Fleet list filter: by status ('all' or one of STATUS_FILTERS), by site type ('' = any) and by text
 * (name, notes or the type label from `typeLabel`), all combined.
 */
export function filterSites(sites, kpis, { q = '', status = 'all', type = '', typeLabel = (k) => k } = {}) {
  const needle = String(q).trim().toLowerCase();
  return sites.filter((s) => (status === 'all' || kpis.statuses[s.id] === status)
    && (!type || s.type === type)
    && (!needle || `${s.name} ${s.notes} ${typeLabel(s.type)}`.toLowerCase().includes(needle)));
}
