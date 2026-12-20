"""Live smoke test against the real satellite catalogues (no mocks). Run manually or in CI.

Prints results as GitHub ::notice:: / ::error:: annotations.
"""
import json, os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
CASES = [("optical", "Bhadla optical", 0), ("optical", "Topaz control (built 2014) optical", 3), ("radar", "Topaz control radar", 3), ("radar", "Alta wind radar (turbine count)", 4)]


def run_case(page, source, label, preset):
    page.goto(BASE + "/index.html")
    page.wait_for_selector("#preset option:nth-child(2)", state="attached")
    page.select_option("#preset", str(preset))
    page.select_option("#source", source)
    try:
        page.wait_for_function("document.querySelectorAll('#stripSvg circle').length > 5", timeout=60000)
        print(f"::notice title={label} scene strip::{page.locator('#stripSvg circle').count()} scenes shown, range {page.text_content('#stripRange')}")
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
    print(f"::notice title={label} bands::{json.dumps(diag)}")
    r = page.evaluate("() => { const r = window.__gridsight.state.result; return { provider: r.provider, before: r.before, after: r.after, size: [r.width, r.height], stats: r.stats }; }")
    s = r["stats"]
    print(f"::notice title={label}::classes {json.dumps({k: round(v) for k, v in s['byClassHa'].items()})} | infra {round(s.get('infraHa') or 0)} ha | solar {round(s.get('pvHa') or 0)} ha (new {round(s.get('newPvHa') or 0)}) | {r['provider']} | {r['before']['date']} -> {r['after']['date']} | grid {r['size']} | valid {s['validPct']:.0f}% | changed {s['changedHa']:.0f} ha ({s['changedPct']:.1f}%)")
    if "targetsAfter" in s:
        print(f"::notice title={label} point targets::before {s.get('targetsBefore')} after {s.get('targetsAfter')} new {s.get('targetsNew')} gone {s.get('targetsGone')}")
    print(json.dumps(r, default=str)[:1500])
    return s["validPct"] > 10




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
        for l in [x for x in logs if x.startswith(("warning", "error"))][-8:]:
            print(f"::warning title=console::{l[:900]}")
        print("\n".join(logs[-30:]))
        b.close()
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
