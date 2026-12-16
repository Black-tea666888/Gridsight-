// Printable one-page report for a monitored site. Pure: returns an HTML string.

import { bboxSizeKm, ringAreaHa } from './geo.js';

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const num = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d));

/** SVG line chart of changed % per check, with the alert threshold as a dashed line. */
export function historySvg(history, threshold, W = 640, H = 200) {
  const pts = history.filter((h) => Number.isFinite(h.changedPct));
  if (pts.length < 1) return '';
  const pad = { l: 40, r: 12, t: 12, b: 28 };
  const max = Math.max(threshold * 1.3, ...pts.map((p) => p.changedPct), 1);
  const x = (i) => pad.l + (pts.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (pts.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.changedPct).toFixed(1)}`).join(' ');
  const dots = pts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.changedPct).toFixed(1)}" r="4" fill="${p.alert ? '#ff5a1f' : '#1f3cff'}"/>`).join('');
  const ty = y(threshold).toFixed(1);
  const labels = pts.map((p, i) => (i === 0 || i === pts.length - 1 ? `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="${pts.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'}" font-size="11" fill="#4d5470">${esc(p.after || '')}</text>` : '')).join('');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Changed area per check">
<line x1="${pad.l}" y1="${H - pad.b}" x2="${W - pad.r}" y2="${H - pad.b}" stroke="#d6daea"/>
<text x="${pad.l - 6}" y="${y(max) + 4}" text-anchor="end" font-size="11" fill="#4d5470">${num(max, 0)}%</text>
<text x="${pad.l - 6}" y="${H - pad.b + 4}" text-anchor="end" font-size="11" fill="#4d5470">0%</text>
<line x1="${pad.l}" y1="${ty}" x2="${W - pad.r}" y2="${ty}" stroke="#ff5a1f" stroke-dasharray="5 4"/>
<polyline points="${line}" fill="none" stroke="#1f3cff" stroke-width="2"/>${dots}${labels}</svg>`;
}

/**
 * site: normalized site; t: translate fn; images: optional { before, after, change } data URLs;
 * now: Date for the "generated" line.
 */
export function siteReportHtml(site, t, images = null, now = new Date()) {
  const size = bboxSizeKm(site.bbox);
  const last = site.history[site.history.length - 1];
  const area = site.polygon ? `${num(ringAreaHa(site.polygon), 1)} ha (polygon)` : `${num(size.w, 2)} × ${num(size.h, 2)} km`;
  const rows = [...site.history].reverse().map((h) => `<tr><td>${esc(h.before)}</td><td>${esc(h.after)}</td><td>${num(h.changedPct, 2)}%</td><td>${num(h.changedHa, 2)}</td><td>${num(h.built, 2)}</td><td>${num(h.validPct, 0)}%</td><td>${h.alert ? '●' : ''}</td></tr>`).join('');
  const imgs = images ? `<div class="imgs">${['before', 'after', 'change'].map((k) => images[k] ? `<figure><img src="${esc(images[k])}" alt=""><figcaption>${esc(t(k === 'change' ? 'layerChange' : k))}</figcaption></figure>` : '').join('')}</div>` : '';
  const status = !last ? '' : site.alert ? `<p class="bad">${esc(t('alertOn'))}: ${num(last.changedPct, 1)}% ≥ ${num(site.threshold, 1)}%</p>` : `<p class="good">${esc(t('ok'))}: ${num(last.changedPct, 1)}%</p>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(site.name)} — GridSight</title>
<style>
body{font:14px/1.5 "IBM Plex Sans",system-ui,sans-serif;color:#0d0f1c;margin:0;padding:28px;max-width:860px}
header{border-bottom:3px solid #1f3cff;padding-bottom:10px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:end;gap:12px}
h1{font:800 26px/1.1 "Schibsted Grotesk",system-ui,sans-serif;margin:0}
.brand{color:#1f3cff;font-weight:800}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0 0 12px}dt{color:#4d5470}dd{margin:0}
table{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:8px}th,td{border-bottom:1px solid #d6daea;padding:5px 6px;text-align:right}th:first-child,td:first-child{text-align:left}td:last-child{color:#ff5a1f}
.imgs{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}.imgs img{width:100%;image-rendering:pixelated;border:1px solid #d6daea;border-radius:6px}figure{margin:0}figcaption{font-size:12px;color:#4d5470}
.bad{color:#ff5a1f;font-weight:600}.good{color:#0f7a4f;font-weight:600}
.foot{margin-top:18px;font-size:11px;color:#4d5470}
.print{position:fixed;right:16px;top:16px;font:600 14px system-ui;padding:10px 16px;border-radius:999px;border:0;background:#1f3cff;color:#fff;cursor:pointer}
@media print{.print{display:none}body{padding:0}}
</style></head><body>
<button class="print" onclick="print()">Print / PDF</button>
<header><div><div class="brand">GridSight</div><h1>${esc(site.name)}</h1></div><div>${esc(t('types.' + site.type))}</div></header>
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
<table><thead><tr><th>${esc(t('before'))}</th><th>${esc(t('after'))}</th><th>${esc(t('changed'))}</th><th>ha</th><th>${esc(t('built'))} ha</th><th>${esc(t('validPx'))}</th><th></th></tr></thead><tbody>${rows}</tbody></table>
<p class="foot">${esc(t('footer'))} · ${esc(now.toISOString().slice(0, 10))}</p>
</body></html>`;
}
