"""Sample real reflectance on a coarse grid so the rules can be tuned offline."""
import json, os
from playwright.sync_api import sync_playwright
BASE = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
JS = """async ([bbox, base, dates]) => {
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
CASES = [("bhadla", box(27.54, 71.91, 10), "2017-02-15", ["2018-02-15", "2019-02-15", "2020-02-15", "2022-02-15", "2024-02-15", "2025-08-15"]),
         ("topaz", box(35.38, -120.07, 10), "2018-06-01", ["2018-10-01", "2019-06-01", "2020-02-01", "2022-06-01", "2023-04-01", "2025-06-01"]),
         ("benban", box(24.46, 32.74, 10), "2017-03-01", ["2018-03-01", "2019-03-01", "2020-03-01", "2022-08-01", "2025-03-01"]),
         ("tsmcaz", box(33.75, -112.15, 3), "2020-12-01", ["2021-06-01", "2021-12-01", "2022-12-01", "2023-12-01", "2024-12-01", "2025-12-01"]),
         ("qigu", box(23.13, 120.09, 3), "2019-11-01", ["2020-11-01", "2021-11-01", "2022-11-01", "2023-11-01", "2024-11-01", "2025-11-01"]),
         ("farm_iowa", box(42.0, -93.5, 5), "2019-07-01", ["2019-11-01", "2020-05-01", "2020-07-15", "2021-11-01", "2023-07-01", "2025-05-15"]),
         ("sahara", box(23.5, 11.0, 5), "2018-03-01", ["2018-08-01", "2020-03-01", "2022-08-01", "2024-03-01", "2025-08-01"])]
with sync_playwright() as p:
    b = p.chromium.launch(); page = b.new_page(); page.set_default_timeout(600000); page.goto(BASE + "/index.html")
    page.wait_for_function("window.__gridsight")
    for name, bbox, base, dates in CASES:
        if name != os.environ.get("SITE", name): continue
        r = page.evaluate(JS, [bbox, base, dates]); n = 0
        for d, v in zip(r["d"], r["v"]):
            for part in range(2):
                print(f"::{'notice' if n < 10 else 'warning'} title={name}|{d}|{part}::{v[part * 3042:(part + 1) * 3042]}"); n += 1
