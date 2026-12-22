// Monitored sites stored in the browser (localStorage), with versioned schema and import/export.

import { validBbox, validRing } from './geo.js';
import { normalizeBuild } from './build.js';

export const STORE_KEY = 'gridsight.v1';
export const SITE_TYPES = ['solar', 'wind', 'hydro', 'thermal', 'nuclear', 'substation', 'storage', 'construction', 'other'];
const MAX_HISTORY = 60;
/** Version of the optical measurement. 2 = 2026-12-22: corrected reflectance and season-aware rules. */
export const METHOD = 3;
/** How often a monitored site falls due for a new check (days). */
export const DUE_CHOICES = [7, 14, 30];
const MAX_RECENT = 10;

export function emptyState() {
  return { version: 1, sites: [], recent: [], settings: { lang: null, maxCloud: 30, windowDays: 20, dueDays: 7 } };
}

export class SiteStore {
  constructor(storage) {
    this.storage = storage;
    this.state = this.load();
    /** Called with 'trimmed' (old check details dropped to fit) or 'failed' (nothing could be saved). */
    this.onSaveIssue = null;
  }

  load() {
    try {
      const raw = this.storage?.getItem(STORE_KEY);
      if (!raw) return emptyState();
      return migrate(JSON.parse(raw));
    } catch {
      return emptyState();
    }
  }

  save() {
    if (!this.storage) return false;
    if (this.write()) return true;
    // Storage is full (about 5 MB per website in most browsers). Shed the least useful data step by step:
    // older check history first, then thumbnails, keeping every site and its newest checks.
    for (const [keep, thumbs] of [[24, false], [12, false], [12, true], [4, true], [1, true]]) {
      compactSites(this.state.sites, keep, thumbs);
      if (this.write()) { this.onSaveIssue?.('trimmed'); return true; }
    }
    this.onSaveIssue?.('failed');
    return false;
  }

  write() {
    try { this.storage.setItem(STORE_KEY, JSON.stringify(this.state)); return true; } catch { return false; }
  }

  get sites() { return this.state.sites; }
  get settings() { return this.state.settings; }
  get recent() { return this.state.recent; }

  /** Remember an analysis; newest first, de-duplicated by area and dates. */
  addRecent(entry) {
    const key = (r) => `${r.bbox.join(',')}|${r.before}|${r.after}`;
    const e = { bbox: entry.bbox.map(Number), before: entry.before, after: entry.after, changedHa: entry.changedHa ?? null, at: new Date().toISOString() };
    this.state.recent = [e, ...this.state.recent.filter((r) => key(r) !== key(e))].slice(0, MAX_RECENT);
    this.save();
    return e;
  }

  clearRecent() { this.state.recent = []; this.save(); }

  setSetting(k, v) { this.state.settings[k] = v; this.save(); }

  addSite(input) {
    const site = normalizeSite({ ...input, id: input.id || newId(), createdAt: input.createdAt || new Date().toISOString(), history: input.history || [] });
    if (!site) throw new Error('Invalid site');
    this.state.sites.push(site);
    this.save();
    return site;
  }

  /**
   * Add many sites with one save. Sites already in the list (same name and area) are skipped,
   * so importing the same file or link twice does not create copies. Returns { added, duplicates }.
   */
  addSites(list) {
    const seen = new Set(this.state.sites.map(siteKey));
    let added = 0, duplicates = 0;
    for (const input of list) {
      const site = normalizeSite({ ...input, id: input.id || newId(), createdAt: input.createdAt || new Date().toISOString(), history: input.history || [] });
      if (!site) continue;
      const k = siteKey(site);
      if (seen.has(k)) { duplicates++; continue; }
      seen.add(k);
      this.state.sites.push(site);
      added++;
    }
    if (added) this.save();
    return { added, duplicates };
  }

  updateSite(id, patch) {
    const i = this.state.sites.findIndex((s) => s.id === id);
    if (i < 0) return null;
    const prev = this.state.sites[i];
    const next = normalizeSite({ ...prev, ...patch, id });
    if (next) {
      const moved = next.baselineDate !== prev.baselineDate || next.mode !== prev.mode
        || next.bbox.join() !== prev.bbox.join() || JSON.stringify(next.polygon) !== JSON.stringify(prev.polygon);
      // A new threshold, baseline or area measures change differently, so a dismissed level no longer applies.
      if (moved || next.threshold !== prev.threshold) next.ackPct = null;
      // The construction timeline belongs to the old baseline and area.
      if (moved && !patch.build) next.build = null;
    }
    if (!next) throw new Error('Invalid site');
    this.state.sites[i] = next;
    this.save();
    return next;
  }

  removeSite(id) {
    const before = this.state.sites.length;
    this.state.sites = this.state.sites.filter((s) => s.id !== id);
    this.save();
    return this.state.sites.length < before;
  }

  getSite(id) { return this.state.sites.find((s) => s.id === id) || null; }

  addCheck(id, check) {
    const s = this.getSite(id);
    if (!s) return null;
    for (const h of s.history) delete h.thumb; // keep only the newest thumbnail to save space
    s.history.push({ ...check, checkedAt: new Date().toISOString() });
    if (s.history.length > MAX_HISTORY) s.history = s.history.slice(-MAX_HISTORY);
    s.lastCheckedAt = new Date().toISOString();
    if (s.recheck) { s.recheck = false; s.ackPct = null; }
    s.alert = !!check.alert;
    this.save();
    return s;
  }

  /** Dismiss the alert and remember the change level, so the same change does not alert again. */
  acknowledge(id) {
    const s = this.getSite(id);
    if (!s) return;
    s.alert = false;
    const last = s.history.at(-1), pct = Number(last?.builtPct ?? last?.changedPct);
    if (Number.isFinite(pct)) s.ackPct = pct;
    this.save();
  }

  exportJson() {
    return JSON.stringify({ app: 'GridSight', ...this.state }, null, 2);
  }

  /** Merge sites from a backup; returns the number imported. Existing ids are replaced. */
  importJson(text) {
    const data = migrate(JSON.parse(text));
    let n = 0;
    for (const s of data.sites) {
      const site = normalizeSite(s);
      if (!site) continue;
      const i = this.state.sites.findIndex((x) => x.id === site.id);
      if (i >= 0) this.state.sites[i] = site; else this.state.sites.push(site);
      n++;
    }
    this.save();
    return n;
  }
}

export function migrate(data) {
  const base = emptyState();
  if (!data || typeof data !== 'object') return base;
  const sites = Array.isArray(data.sites) ? data.sites.map(normalizeSite).filter(Boolean) : [];
  const recent = Array.isArray(data.recent) ? data.recent.filter((r) => r && validBbox(r.bbox) && /^\d{4}-\d{2}-\d{2}$/.test(r.before || '') && /^\d{4}-\d{2}-\d{2}$/.test(r.after || '')).slice(0, MAX_RECENT) : [];
  const settings = { ...base.settings, ...(data.settings || {}) };
  settings.dueDays = DUE_CHOICES.includes(Number(settings.dueDays)) ? Number(settings.dueDays) : 7;
  // Optical checks made with an older METHOD are not comparable with new ones: ask for a fresh check.
  for (const s of sites) if (s.mode !== 'radar' && s.history.length && !(s.history.at(-1).v >= METHOD)) s.recheck = true;
  return { version: 1, sites, recent, settings };
}

export function normalizeSite(s) {
  if (!s || typeof s !== 'object') return null;
  const bbox = Array.isArray(s.bbox) ? s.bbox.map(Number) : null;
  if (!validBbox(bbox)) return null;
  const threshold = Number(s.threshold);
  return {
    id: String(s.id || newId()).slice(0, 40),
    name: String(s.name || 'Untitled site').slice(0, 80),
    type: SITE_TYPES.includes(s.type) ? s.type : 'other',
    bbox,
    mode: s.mode === 'radar' ? 'radar' : 'optical',
    polygon: validRing(s.polygon) ? s.polygon.map((p) => [Number(p[0]), Number(p[1])]) : null,
    baselineDate: /^\d{4}-\d{2}-\d{2}$/.test(s.baselineDate || '') ? s.baselineDate : null,
    threshold: Number.isFinite(threshold) && threshold > 0 ? Math.min(threshold, 100) : 5,
    notes: String(s.notes || '').slice(0, 1000),
    createdAt: s.createdAt || new Date().toISOString(),
    lastCheckedAt: s.lastCheckedAt || null,
    alert: !!s.alert,
    ackPct: Number.isFinite(Number(s.ackPct)) && s.ackPct !== null && s.ackPct !== '' ? Number(s.ackPct) : null,
    history: Array.isArray(s.history) ? s.history.slice(-MAX_HISTORY) : [],
    build: normalizeBuild(s.build),
    recheck: !!s.recheck,
  };
}

/** Identity of a site for duplicate detection: name (case-insensitive), area to about 10 m, and data source. */
export function siteKey(s) {
  return `${String(s.name || '').trim().toLowerCase()}|${s.bbox.map((v) => Number(v).toFixed(4)).join(',')}|${s.mode === 'radar' ? 'r' : 'o'}`;
}

/** Keep only the newest `keep` checks per site; with `dropThumbs`, also remove change thumbnails. */
export function compactSites(sites, keep, dropThumbs = false) {
  for (const s of sites) {
    if (!Array.isArray(s.history)) continue;
    if (s.history.length > keep) s.history = s.history.slice(-keep);
    if (dropThumbs) for (const h of s.history) delete h.thumb;
    if (dropThumbs && s.build) s.build.map = '';
  }
}

/** Sites due for a check (never checked, or older than `days`). */
export function dueSites(sites, days = 7, now = Date.now()) {
  return sites.filter((s) => !s.lastCheckedAt || s.recheck || now - Date.parse(s.lastCheckedAt) > days * 864e5);
}

function newId() {
  return 's' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** Compact, URL-safe encoding of a site list for sharing by link (no history). */
export function encodeShare(sites) {
  const data = sites.map((s) => ({ n: s.name, t: s.type, b: s.bbox.map((v) => Math.round(v * 1e5) / 1e5), th: s.threshold, bd: s.baselineDate || undefined, p: s.polygon ? s.polygon.map((q) => q.map((v) => Math.round(v * 1e5) / 1e5)) : undefined, m: s.mode === 'radar' ? 'r' : undefined }));
  const json = JSON.stringify({ v: 1, s: data });
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decode a shared site list; returns normalized sites with fresh ids, or [] when invalid. */
export function decodeShare(code) {
  try {
    const b64 = String(code).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const data = JSON.parse(json);
    if (!data || data.v !== 1 || !Array.isArray(data.s)) return [];
    return data.s.slice(0, 200).map((x) => normalizeSite({ name: x.n, type: x.t, bbox: x.b, threshold: x.th, baselineDate: x.bd, polygon: x.p, mode: x.m === 'r' ? 'radar' : 'optical', history: [] })).filter(Boolean);
  } catch {
    return [];
  }
}
