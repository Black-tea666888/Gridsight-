"""Live smoke test against the real satellite catalogues (no mocks). Run manually or in CI.

Prints results as GitHub ::notice:: / ::error:: annotations.
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
CASES = [("radar", "Topaz control radar", 3), ("radar", "Benban radar", 1), ("radar", "Bhadla radar", 0), ("radar", "Noor radar", 2), ("optical", "Bhadla optical", 0), ("optical", "Topaz control (built 2014) optical", 3), ("optical", "TSMC Arizona", 8), ("optical", "Changhua", 6)]


def run_case(page, source, label, preset):
    page.goto(BASE + "/index.html")
    page.wait_for_selector("#preset option:nth-child(2)", state="attached")
    page.evaluate("document.querySelectorAll('details.fold').forEach((d) => { d.open = true; })")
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
    r = page.evaluate("() => { const r = window.__gridsight.state.result; return { provider: r.provider, before: r.before, after: r.after, confirm: r.confirmDate, size: [r.width, r.height], stats: r.stats }; }")
    s = r["stats"]
    print(f"::notice title={label}::classes {json.dumps({k: round(v) for k, v in s['byClassHa'].items()})} | infra {round(s.get('infraHa') or 0)} ha ({s.get('infraPct') or 0:.1f}%) | new panels {round(s.get('newPvHa') or 0)} ha | {r['provider']} | {r['before']['date']} -> {r['after']['date']} (checked {r.get('confirm')}) | grid {r['size']} | valid {s['validPct']:.0f}% | changed {s['changedHa']:.0f} ha ({s['changedPct']:.1f}%)")
    print(json.dumps(r, default=str)[:1500])
    return s["validPct"] > 10




TIMELINES = [(1, "Benban"), (3, "Topaz control")]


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


def run_visitor(b):
    """What a visitor meets on a phone: time to a result, the real place name, and the share card."""
    for lang, bbox in [("zh-TW", "120.27,22.99,120.30,23.02"), ("en-US", "-112.175,33.762,-112.142,33.789"), ("ja-JP", "130.83,32.87,130.86,32.90")]:
        c = b.new_context(viewport={"width": 390, "height": 844}, locale=lang, is_mobile=True, has_touch=True)
        page = c.new_page(); t0 = time.time()
        page.goto(f"{BASE}/index.html#analyze?bbox={bbox}&b=2021-10-20&a=2025-10-20&go=1")
        page.wait_for_function("window.__gridsight.state.result || !document.querySelector('#runError').hidden", timeout=180000)
        took = time.time() - t0
        page.wait_for_timeout(4000)
        said = page.text_content("#rSummary") or page.text_content("#runError")
        page.evaluate("document.querySelector('#saveSiteBtn').click()"); page.wait_for_timeout(5000)
        print(f"::notice title=visitor {lang}::{took:.0f} s | name: {page.input_value('#fName')} | {said}")
        c.close()


def main():
    ok = True
    with sync_playwright() as p:
        b = p.chromium.launch()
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
        try:
            run_visitor(b)
        except Exception as e:  # noqa: BLE001
            print(f"::error title=visitor::{type(e).__name__}: {str(e)[:300]}")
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
