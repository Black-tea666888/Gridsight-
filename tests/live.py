"""Live smoke test against the real satellite catalogues (no mocks). Run manually or in CI.

Prints results as GitHub ::notice:: / ::error:: annotations.
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
CASES = []


def run_case(page, source, label, preset):
    page.goto(BASE + "/index.html")
    page.wait_for_selector("#preset option:nth-child(2)", state="attached")
    page.select_option("#preset", str(preset))
    page.select_option("#source", source)
    try:
        page.wait_for_function("document.querySelectorAll('#stripSvg circle').length > 5", timeout=60000)
        print(f"::debug title={label} scene strip::{page.locator('#stripSvg circle').count()} scenes shown, range {page.text_content('#stripRange')}")
    except Exception as e:  # noqa: BLE001
        print(f"::error title={label} scene strip::{page.text_content('#stripLoad')} {type(e).__name__}")
    page.evaluate("window.__gridsight.state.result = null")
    page.click("#runBtn")
    page.wait_for_function("window.__gridsight.state.result || !document.querySelector('#runError').hidden", timeout=240000)
    err = page.evaluate("document.querySelector('#runError').hidden ? null : document.querySelector('#runError').textContent")
    if err:
        print(f"::error title={label}::{err}")
        return False
    diag = page.evaluate("""() => { const r = window.__gridsight.state.result; const m = (a) => { let s = 0, n = 0; for (let i = 0; i < a.length; i += 7) { if (a[i] > 0) { s += a[i]; n++; } } return n ? +(s / n).toFixed(4) : null; };
        const out = {}; for (const k of ['before', 'after']) { const b = r[k + 'Bands']; out[k] = Object.fromEntries(['blue', 'red', 'nir', 'swir', 'vv', 'vh'].filter((x) => b[x]).map((x) => [x, m(b[x])])); out[k].baseline = r[k].baseline; }
        return out; }""")
    print(f"::debug title={label} bands::{json.dumps(diag)}")
    r = page.evaluate("() => { const r = window.__gridsight.state.result; return { provider: r.provider, before: r.before, after: r.after, size: [r.width, r.height], stats: r.stats }; }")
    s = r["stats"]
    print(f"::notice title={label}::classes {json.dumps({k: round(v) for k, v in s['byClassHa'].items()})} | infra {round(s.get('infraHa') or 0)} ha ({s.get('infraPct') or 0:.1f}%) | new panels {round(s.get('newPvHa') or 0)} ha | {r['provider']} | {r['before']['date']} -> {r['after']['date']} | grid {r['size']} | valid {s['validPct']:.0f}% | changed {s['changedHa']:.0f} ha ({s['changedPct']:.1f}%)")
    print(json.dumps(r, default=str)[:1500])
    return s["validPct"] > 10




TIMELINES = [(1, "Benban"), (8, "TSMC Arizona"), (3, "Topaz control"), (5, "Qigu"), (7, "Micron NY")]


def run_timeline(b, preset, label):
    """Construction timeline on a real site, through the same button a visitor presses."""
    page = b.new_page(viewport={"width": 1300, "height": 900})
    page.goto(BASE + "/index.html#sites")
    page.evaluate("""async (i) => { const { PRESETS } = await import('./js/presets.js'); const { bboxFromCenter } = await import('./js/core/geo.js'); const p = PRESETS[i];
        window.__gridsight.store.state.sites = [];
        const s = window.__gridsight.store.addSite({ name: p.name, type: p.type, bbox: bboxFromCenter(p.lat, p.lon, p.side), threshold: 5, baselineDate: p.before }); location.hash = '#site?id=' + s.id; }""", preset)
    page.wait_for_selector("#bdRun", state="visible")
    t0 = time.time()
    page.click("#bdRun")
    page.wait_for_function("!document.querySelector('#bdBody').hidden || !document.querySelector('#bdError').hidden", timeout=420000)
    d = page.evaluate("() => { const { map, ...x } = window.__gridsight.store.sites[0].build || {}; return { ...x, mapKB: Math.round((map || '').length / 1024) }; }")
    print(f"::warning title=took {label}::{time.time() - t0:.0f} s")
    err = page.evaluate("document.querySelector('#bdError').hidden ? '' : document.querySelector('#bdError').textContent")
    print(f"::notice title=timeline {label}::{page.text_content('#bdText')} {err} | {json.dumps(d)}")
    page.close()


RADAR = """async ([bbox, before, after]) => {
  const g = window.__gridsight, P = g.pipeline, R = P.reader, an = await import('./js/core/analysis.js'), st = await import('./js/core/stac.js');
  if (!window.GeoTIFF) await new Promise((r) => { const s = document.createElement('script'); s.src = 'vendor/geotiff.js'; s.onload = r; document.head.append(s); });
  R.GeoTIFF = window.GeoTIFF;
  const o = await P.analyze({ bbox, beforeDate: before, afterDate: after, windowDays: 30 });
  const srch = async (d) => (await P.stac.search(bbox, st.dateWindow(d, 40), 100, d, ['s1'])), A = await srch(before), B = await srch(after);
  R.signHref = (p, h) => P.stac.signHref(p, h);
  const orb = (x) => x.properties['sat:relative_orbit'] + x.properties['sat:orbit_state'];
  const near = (l, d) => [...l].sort((x, y) => Math.abs(new Date(x.properties.datetime) - new Date(d)) - Math.abs(new Date(y.properties.datetime) - new Date(d)));
  let pick = null; for (const c of near(A.items, before)) { const a = near(A.items.filter((x) => orb(x) === orb(c)), before), b = near(B.items.filter((x) => orb(x) === orb(c)), after); if (a.length && b.length && (!pick || Math.min(a.length, b.length, 5) > Math.min(pick.a.length, pick.b.length, 5))) pick = { a, b, o: orb(c) }; }
  const grid = o.grid, W = grid.width, H = grid.height, rd = async (l) => { const s = []; for (const x of l.slice(0, 5)) s.push(await R.readRadar(A.provider, x, grid)); return s; };
  const ra = await rd(pick.a), rb = await rd(pick.b), out = { orbit: pick.o, n: [ra.length, rb.length], size: [W, H] };
  const mean = (s, k) => { const z = { vv: new Float32Array(W * H), vh: new Float32Array(W * H) }; for (const b of ['vv', 'vh']) for (let i = 0; i < W * H; i++) { let v = 0, m = 0; for (const x of s.slice(0, k)) if (x[b][i] > 0) { v += x[b][i]; m++; } z[b][i] = m ? v / m : 0; } return z; };
  const db = (v) => 10 * Math.log10(v), med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  for (const k of [1, 3, 5]) { const a = mean(ra, k), b = mean(rb, k);
    const box = (x) => ({ vv: an.boxMean(x.vv, W, H), vh: an.boxMean(x.vh, W, H) }), fa = box(a), fb = box(b), sh = {};
    for (const p of ['vv', 'vh']) { const d = []; for (let i = 0; i < W * H; i += 11) if (fa[p][i] > 0 && fb[p][i] > 0) d.push(db(fb[p][i]) - db(fa[p][i])); sh[p] = med(d); }
    for (const s of [0, 1]) for (const [name, th, both] of [['any3', 3, 0], ['any4', 4, 0], ['sum', 2.5, 1]]) { let tp = 0, T = 0, fp = 0, N = 0, dn = 0;
      for (let i = 0; i < W * H; i++) { if (!(fa.vv[i] > 0 && fb.vv[i] > 0) || o.classes[i] >= 254) continue; const v = db(fb.vv[i]) - db(fa.vv[i]) - s * sh.vv, h = db(fb.vh[i]) - db(fa.vh[i]) - s * sh.vh, x = both ? (v + h) / 2 : Math.abs(v) > Math.abs(h) ? v : h;
        const c = Math.abs(x) >= th; if (o.classes[i] === 1) { T++; tp += x >= th; dn += x <= -th; } else { N++; fp += c; } }
      out[`k${k}s${s}${name}`] = [100 * tp / T, 100 * dn / T, 100 * fp / N].map((v) => +v.toFixed(1)); }
    out['shift' + k] = [+sh.vv.toFixed(2), +sh.vh.toFixed(2)]; }
  return out; }"""


def radar_lab(b):
    from math import cos, radians
    def box(lat, lon, km):
        a = km / 2 / 110.574; o = km / 2 / (111.32 * cos(radians(lat)))
        return [lon - o, lat - a, lon + o, lat + a]
    for name, bb, x, y in [("topaz", box(35.38, -120.07, 10), "2018-06-01", "2024-06-01"), ("benban", box(24.43, 32.71, 10), "2017-03-01", "2021-01-10"), ("bhadla", box(27.5, 71.95, 10), "2017-02-15", "2021-01-20"),
                           ("noor", box(31.02, -6.87, 5), "2017-01-15", "2021-06-01"), ("changhua", box(24.12, 120.42, 5), "2018-10-01", "2024-02-01"), ("iowa", box(42.0, -93.5, 5), "2021-07-01", "2024-07-01"), ("sahara", box(23.5, 11.0, 5), "2018-03-01", "2024-03-01"), ("micron", box(43.19, -76.17, 3), "2024-09-01", "2026-09-10")]:
        page = b.new_page(); page.set_default_timeout(400000); page.goto(BASE + "/index.html"); page.wait_for_function("window.__gridsight")
        try: print(f"::notice title=radar {name}::{json.dumps(page.evaluate(RADAR, [bb, x, y]))}")
        except Exception as e: print(f"::warning title=radar {name}::{str(e)[:300]}")
        page.close()


def main():
    ok = True
    with sync_playwright() as p:
        b = p.chromium.launch()
        radar_lab(b)
        page = b.new_page(viewport={"width": 1300, "height": 900})
        logs = []
        page.on("console", lambda m: logs.append(f"{m.type}: {m.text}"))
        page.on("requestfailed", lambda r: logs.append(f"error: request failed {r.url[:200]} {r.failure}"))
        page.on("response", lambda r: r.status >= 400 and logs.append(f"error: HTTP {r.status} {r.url[:200]}"))
        for source, label, preset in CASES:
            try:
                ok = run_case(page, source, label, preset) and ok
            except Exception as e:  # noqa: BLE001
                print(f"::error title={label}::{type(e).__name__}: {e}")
                ok = False
        for preset, label in TIMELINES:
            try:
                run_timeline(b, preset, label)
            except Exception as e:  # noqa: BLE001
                print(f"::error title=timeline {label}::{type(e).__name__}: {str(e)[:300]}")
                ok = False
        for l in [x for x in logs if x.startswith(("warning", "error"))][-8:]:
            print(f"::warning title=console::{l[:900]}")
        print("\n".join(logs[-30:]))
        b.close()
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
