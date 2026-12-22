"""Sample real reflectance on a coarse grid so the rules can be tuned offline."""
import json, os
from playwright.sync_api import sync_playwright
BASE = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
JS = """async ([bbox, base]) => {
  const dates = (await import('./js/core/build.js')).timelineDates(base, '2026-12-20');
  const g = window.__gridsight;
  if (!window.GeoTIFF) await new Promise((r) => { const s = document.createElement('script'); s.src = 'vendor/geotiff.js'; s.onload = r; document.head.append(s); });
  g.pipeline.reader.GeoTIFF = window.GeoTIFF; g.pipeline.reader.keepScenes = new Map();
  const N = 26, out = { d: [], v: [] };
  const enc = (b) => { let s = ''; const W = b.width, H = b.height; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = Math.floor((y + .5) * H / N) * W + Math.floor((x + .5) * W / N); s += (b.scl ? b.scl[i] : 4).toString(16); for (const k of ['green', 'red', 'nir', 'swir']) s += Math.max(0, Math.min(1295, Math.round(b[k][i] * 2000))).toString(36).padStart(2, '0'); } return s; };
  for (const d of dates) {
    try { const r = await g.pipeline.analyze({ bbox, beforeDate: base, afterDate: d, windowDays: 30, maxCloud: 30 });
      if (!out.d.length) { out.d.push(r.before.date); out.v.push(enc(r.beforeBands)); }
      out.d.push(r.after.date + ' ' + r.after.baseline); out.v.push(enc(r.afterBands));
    } catch (e) { out.d.push(d + ' ' + (e.code || e.message)); out.v.push(''); }
  }
  return out; }"""
def box(lat, lon, km):
    import math
    a = km / 2 / 110.574; o = km / 2 / (111.32 * math.cos(math.radians(lat)))
    return [lon - o, lat - a, lon + o, lat + a]
CASES = [("bhadla", box(27.50, 71.95, 10), "2017-02-15", 0), ("benban", box(24.43, 32.71, 10), "2017-03-01", 0), ("noor", box(31.02, -6.87, 5), "2017-01-15", 0),
         ("topaz", box(35.38, -120.07, 10), "2018-06-01", 0), ("alta", box(35.07, -118.35, 10), "2018-05-01", 0), ("qigu", box(23.13, 120.09, 3), "2019-11-01", 0),
         ("changhua", box(24.12, 120.42, 5), "2018-10-01", 0), ("micron", box(43.19, -76.17, 3), "2024-09-01", 0), ("tsmcaz", box(33.775, -112.158, 3), "2020-12-01", 0),
         ("iowa", box(42.0, -93.5, 5), "2021-07-01", 0), ("sahara", box(23.5, 11.0, 5), "2018-03-01", 0), ("po", box(45.1, 8.9, 5), "2020-07-01", 0)]
with sync_playwright() as p:
    b = p.chromium.launch(); page = b.new_page(); page.set_default_timeout(600000); page.goto(BASE + "/index.html")
    page.wait_for_function("window.__gridsight")
    for name, bbox, base, dates in CASES:
        if name != os.environ.get("SITE", name): continue
        r = page.evaluate(JS, [bbox, base, dates]); n = 0
        for d, v in zip(r["d"], r["v"]):
            for part in range(2):
                print(f"::{'notice' if n < 10 else 'warning' if n < 20 else 'error'} title={name}|{d}|{part}::{v[part * 3042:(part + 1) * 3042]}"); n += 1
