// Fleet (portfolio) metrics for monitored energy sites. Pure functions.

import { dueSites } from './store.js';

/** Utility-scale ground-mount PV packs roughly 0.4–0.7 MW per hectare of array footprint. */
export const MW_PER_HA = { lo: 0.4, mid: 0.55, hi: 0.7 };

export function capacityMw(pvHa) {
  const ha = Math.max(0, Number(pvHa) || 0);
  return { lo: ha * MW_PER_HA.lo, mid: ha * MW_PER_HA.mid, hi: ha * MW_PER_HA.hi };
}

export function lastCheck(site) {
  return site.history.length ? site.history[site.history.length - 1] : null;
}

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
    newPvHa += Number(c.newPvHa ?? 0) || 0;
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
    || ((lastCheck(b)?.changedPct ?? -1) - (lastCheck(a)?.changedPct ?? -1))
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
