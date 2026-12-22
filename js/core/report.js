// Printable one-page report for a monitored site. Pure: returns an HTML string.

import { bboxSizeKm, ringAreaHa } from './geo.js';
import { levelOf } from './fleet.js';
import { buildSvg, buildText } from './build.js';

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const num = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d));

/** SVG line chart of changed % per check, with the alert threshold as a dashed line. */
export function historySvg(history, threshold, W = 640, H = 200, day = (d) => d) {
  const pts = history.filter((h) => Number.isFinite(levelOf(h)));
  if (pts.length < 1) return '';
  const pad = { l: 40, r: 12, t: 12, b: 28 };
  const max = Math.max(threshold * 1.3, ...pts.map((p) => levelOf(p)), 1);
  const x = (i) => pad.l + (pts.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (pts.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(levelOf(p)).toFixed(1)}`).join(' ');
  const dots = pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(levelOf(p)).toFixed(1)}" r="4" fill="${p.alert ? '#ff5a1f' : '#1f3cff'}"><title>${esc(p.after || String(p.checkedAt || '').slice(0, 10))}: ${num(levelOf(p), 1)}%</title></circle>`).join('');
  const ty = y(threshold).toFixed(1);
  const labels = pts.map((p, i) => (i === 0 || i === pts.length - 1 ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="${pts.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'}" font-size="11" fill="var(--muted,#4d5470)">${esc(p.after ? day(p.after) : '')}</text>` : '')).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Changed area per check">
<line x1="${pad.l}" y1="${H - pad.b}" x2="${W - pad.r}" y2="${H - pad.b}" stroke="var(--line,#d6daea)"/>
<text x="${pad.l - 6}" y="${y(max) + 4}" text-anchor="end" font-size="11" fill="var(--muted,#4d5470)">${num(max, 0)}%</text>
<text x="${pad.l - 6}" y="${H - pad.b + 4}" text-anchor="end" font-size="11" fill="var(--muted,#4d5470)">0%</text>
<line x1="${pad.l}" y1="${ty}" x2="${W - pad.r}" y2="${ty}" stroke="#ff5a1f" stroke-dasharray="5 4"/>
<polyline points="${line}" fill="none" stroke="var(--cobalt,#1f3cff)" stroke-width="2"/>${dots}${labels}</svg>`;
}

/**
 * site: normalized site; t: translate fn; images: optional { before, after, change } data URLs;
 * now: Date for the "generated" line.
 */
const CSS = `body{font:14px/1.5 "IBM Plex Sans",system-ui,sans-serif;color:#0d0f1c;margin:0;padding:28px;max-width:860px}
header{border-bottom:3px solid #1f3cff;padding-bottom:10px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:end;gap:12px}
h1{font:800 26px/1.1 "Schibsted Grotesk",system-ui,sans-serif;margin:0}
h2{font:800 20px/1.2 "Schibsted Grotesk",system-ui,sans-serif;margin:24px 0 8px}
.brand{color:#1f3cff;font-weight:800}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0 0 12px}dt{color:#4d5470}dd{margin:0}
table{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:8px}th,td{border-bottom:1px solid #d6daea;padding:5px 6px;text-align:right}th:first-child,td:first-child{text-align:left}td.flag{color:#c2410c}
.imgs{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}.imgs img{width:100%;image-rendering:pixelated;border:1px solid #d6daea;border-radius:6px}figure{margin:0}figcaption{font-size:12px;color:#4d5470}
.bad{color:#c2410c;font-weight:600}.good{color:#0f7a4f;font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin:8px 0 16px}.kpis div{border:1px solid #d6daea;border-radius:8px;padding:8px 10px}.kpis span{display:block;font-size:11px;color:#4d5470}.kpis b{font:600 20px "IBM Plex Mono",monospace}
section.site{break-before:page;page-break-before:always}
.foot{margin-top:18px;font-size:11px;color:#4d5470}
.print{position:fixed;right:16px;top:16px;font:600 14px system-ui;padding:10px 16px;border-radius:999px;border:0;background:#1f3cff;color:#fff;cursor:pointer}
@media print{.print{display:none}body{padding:0}}`;

function page(title, body, t, now) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — GridSight</title><style>${CSS}</style></head><body>
<button class="print" onclick="print()">Print / PDF</button>
${body}
<p class="foot">${esc(t('footer'))} · ${esc(now.toISOString().slice(0, 10))}</p>
</body></html>`;
}

/** One site's report body (no page wrapper). */
export function siteSection(site, t, images = null, heading = 'h1') {
  const size = bboxSizeKm(site.bbox);
  const last = site.history[site.history.length - 1];
  const area = site.polygon ? `${num(ringAreaHa(site.polygon), 1)} ha (polygon)` : `${num(size.w, 2)} × ${num(size.h, 2)} km`;
  const rows = [...site.history].reverse().map((h) => `<tr><td>${esc(h.before)}</td><td>${esc(h.after)}</td><td>${num(levelOf(h), 2)}%</td><td>${num(h.infraHa ?? h.changedHa, 2)}</td><td>${num(h.built, 2)}</td><td>${num(h.validPct, 0)}%</td><td class="flag">${h.alert ? '●' : ''}</td></tr>`).join('');
  const imgs = images ? `<div class="imgs">${['before', 'after', 'change'].map((k) => images[k] ? `<figure><img src="${esc(images[k])}" alt=""><figcaption>${esc(t(k === 'change' ? 'layerChange' : k))}</figcaption></figure>` : '').join('')}</div>` : '';
  const status = !last ? '' : site.alert ? `<p class="bad">${esc(t('alertOn'))}: ${num(levelOf(last), 1)}% ≥ ${num(site.threshold, 1)}%</p>` : `<p class="good">${esc(t('ok'))}: ${num(levelOf(last), 1)}%</p>`;
  const H = heading === 'h1' ? 'h1' : 'h2';
  return `<header><div><div class="brand">GridSight</div><${H}>${esc(site.name)}</${H}></div><div>${esc(t('types.' + site.type))}</div></header>
<dl>
<dt>${esc(t('bboxLabel'))}</dt><dd>${site.bbox.map((v) => num(v, 5)).join(', ')}</dd>
<dt>${esc(t('sideKm'))}</dt><dd>${esc(area)}</dd>
<dt>${esc(t('baseline'))}</dt><dd>${esc(site.baselineDate || '—')}</dd>
<dt>${esc(t('threshold'))}</dt><dd>${num(site.threshold, 1)}%</dd>
<dt>${esc(t('lastCheck'))}</dt><dd>${esc(site.lastCheckedAt ? site.lastCheckedAt.slice(0, 10) : t('never'))}</dd>
${site.notes ? `<dt>${esc(t('notes'))}</dt><dd>${esc(site.notes)}</dd>` : ''}
</dl>
${status}${imgs}
${historySvg(site.history, site.threshold)}
${site.build ? `<h3>${esc(t('bdTitle'))}</h3><p>${esc(buildText(site.build, t, num, site.type === 'solar'))}</p>${buildSvg(site.build)}` : ''}
${rows ? `<table><thead><tr><th>${esc(t('before'))}</th><th>${esc(t('after'))}</th><th>${esc(t('builtShare'))}</th><th>${esc(t('kpiInfra'))} ha</th><th>${esc(t('built'))} ha</th><th>${esc(t('validPx'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : ''}`;
}

/**
 * site: normalized site; t: translate fn; images: optional { before, after, change } data URLs;
 * now: Date for the "generated" line.
 */
export function siteReportHtml(site, t, images = null, now = new Date()) {
  return page(site.name, siteSection(site, t, images), t, now);
}

/** Whole-fleet report: summary page with KPIs and a site table, then one page per site. */
export function fleetReportHtml(sites, kpis, t, now = new Date()) {
  const st = { alert: 'stAlert', due: 'stDue', new: 'stNew', ok: 'stOk' };
  const k = kpis;
  const rows = sites.map((s) => {
    const last = s.history[s.history.length - 1];
    return `<tr><td>${esc(s.name)}</td><td>${esc(t('types.' + s.type))}</td><td>${esc(t(st[k.statuses[s.id]]))}</td><td>${esc(s.lastCheckedAt ? s.lastCheckedAt.slice(0, 10) : '—')}</td><td>${last ? num(levelOf(last), 1) + '%' : '—'}</td><td>${last ? num(last.infraHa ?? last.changedHa, 1) : '—'}</td><td>${s.type === 'solar' && last?.newPvHa ? '≈ ' + num(last.newPvHa * 0.55, 0) : '—'}</td></tr>`;
  }).join('');
  const kp = [[t('kpiSites'), num(k.count, 0)], [t('kpiAlerts'), num(k.alerts, 0)], [t('kpiDue'), num(k.due, 0)], [t('kpiInfra'), num(k.infraHa, 0) + ' ha'], [t('kpiMw'), '≈ ' + num(k.mw.mid, 0) + ' MW']]
    .map(([a, b]) => `<div><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
  const cover = `<header><div><div class="brand">GridSight</div><h1>${esc(t('fleetTitle'))}</h1></div><div>${esc(now.toISOString().slice(0, 10))}</div></header>
<div class="kpis">${kp}</div>
<p>${esc(t('mwNote'))}</p>
<table><thead><tr><th>${esc(t('siteName'))}</th><th>${esc(t('siteType'))}</th><th></th><th>${esc(t('lastCheck'))}</th><th>${esc(t('builtShare'))}</th><th>${esc(t('kpiInfra'))} ha</th><th>MW</th></tr></thead><tbody>${rows}</tbody></table>`;
  const sections = sites.map((s) => {
    const last = s.history[s.history.length - 1];
    return `<section class="site">${siteSection(s, t, last?.thumb ? { change: last.thumb } : null, 'h2')}</section>`;
  }).join('');
  return page(t('fleetTitle'), cover + sections, t, now);
}
