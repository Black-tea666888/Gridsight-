"""Probe: is the -0.1 offset already applied in the Earth Search files?"""
import json, os
from playwright.sync_api import sync_playwright
BASE = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
JS = """async ([bbox, day]) => {
  const g = window.__gridsight, { PROVIDERS } = await import('./js/core/stac.js');
  if (!window.GeoTIFF) await new Promise((r) => { const s = document.createElement('script'); s.src = 'vendor/geotiff.js'; s.onload = r; document.head.append(s); });
  const R = g.pipeline.reader; R.GeoTIFF = window.GeoTIFF;
  const out = [];
  const list = Array.isArray(PROVIDERS) ? PROVIDERS : Object.values(PROVIDERS);
  for (const p of list.filter((x) => x.id !== 's1')) {
    try {
      const d = new Date(day + 'T00:00:00Z'), z = new Date(+d + 864e5);
      const s = await g.pipeline.stac.search(bbox, `${d.toISOString()}/${z.toISOString()}`, 100, day, [p.id]);
      R.signHref = (a, h) => g.pipeline.stac.signHref(a, h);
      for (const it of s.items.slice(0, 2)) {
        const grid = R.gridFor(it, bbox), row = { p: p.id, id: it.id, pb: it.properties['s2:processing_baseline'], flag: it.properties['earthsearch:boa_offset_applied'] };
        for (const k of ['blue', 'red', 'nir']) { const { data, asset } = await R.readAsset(p, it, k, grid, 'nearest'); let n = 0, t = 0, lo = 1e9; for (const v of data) if (v) { n++; t += v; if (v < lo) lo = v; } row[k] = [Math.round(t / n), lo, asset['raster:bands']?.[0]?.offset ?? null]; }
        out.push(row);
      }
    } catch (e) { out.push({ p: p.id, err: String(e.message || e) }); }
  }
  return out; }"""
CASES = [("Bhadla 2020", [71.87, 27.5, 71.95, 27.58], "2020-01-26"), ("Bhadla 2022-12", [71.87, 27.5, 71.95, 27.58], "2022-12-31"), ("Bhadla 2024", [71.87, 27.5, 71.95, 27.58], "2024-12-05"), ("Bhadla 2017", [71.87, 27.5, 71.95, 27.58], "2017-02-05"), ("Topaz 2024", [-120.1, 35.35, -120.03, 35.42], "2024-05-30"), ("Bhadla 2018", [71.87, 27.5, 71.95, 27.58], "2018-03-07")]
with sync_playwright() as p:
    b = p.chromium.launch(); page = b.new_page(); page.goto(BASE + "/index.html")
    page.wait_for_function("window.__gridsight")
    for name, bbox, day in CASES:
        print(f"::notice title=probe {name}::{json.dumps(page.evaluate(JS, [bbox, day]))}")
