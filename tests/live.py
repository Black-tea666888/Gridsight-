"""Live smoke test against the real satellite catalogues (no mocks). Run manually or in CI.

Prints results as GitHub ::notice:: / ::error:: annotations.
"""
import json, os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
CASES = [("optical", "Bhadla optical", 0), ("optical", "Topaz control (built 2014) optical", 3), ("radar", "Topaz control radar", 3)]


def run_case(page, source, label, preset):
    page.goto(BASE + "/index.html")
    page.wait_for_selector("#preset option:nth-child(2)", state="attached")
    page.select_option("#preset", str(preset))
    page.select_option("#source", source)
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
    print(json.dumps(r, default=str)[:1500])
    return s["validPct"] > 10


PROBE_JS = """async () => {
  const out = [];
  const t = async (label, url, init) => {
    const t0 = performance.now();
    try { const r = await fetch(url, init); const txt = (await r.text()).slice(0, 160).replace(/\\s+/g, ' ');
      out.push(`${label}: ${r.status} ${Math.round(performance.now() - t0)}ms ${txt}`); return { r, txt }; }
    catch (e) { out.push(`${label}: ERR ${e.message}`); return null; }
  };
  const PC = 'https://planetarycomputer.microsoft.com/api';
  for (let i = 0; i < 3; i++) await t(`token s1 #${i + 1}`, `${PC}/sas/v1/token/sentinel-1-rtc`);
  await t('token s2', `${PC}/sas/v1/token/sentinel-2-l2a`);
  const s = await fetch(`${PC}/stac/v1/search`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ collections: ['sentinel-1-rtc'], bbox: [71.86, 27.49, 71.96, 27.59], datetime: '2020-02-01T00:00:00Z/2020-02-20T00:00:00Z', limit: 1 }) }).then((r) => r.json()).catch(() => null);
  const href = s?.features?.[0]?.assets?.vv?.href;
  out.push('sample href: ' + (href || 'none'));
  if (href) {
    const sg = await t('sign endpoint', `${PC}/sas/v1/sign?href=${encodeURIComponent(href)}`);
    let signed = null; try { signed = JSON.parse(sg?.txt || '{}').href; } catch {}
    const tok = await fetch(`${PC}/sas/v1/token/sentinel-1-rtc`).then((r) => r.ok ? r.json() : null).catch(() => null);
    const url = signed || (tok ? `${href}?${tok.token}` : null);
    if (url) await t('blob range read', url, { headers: { Range: 'bytes=0-1023' } });
    await t('blob unsigned', href, { headers: { Range: 'bytes=0-1023' } });
  }
  return out;
}"""


def main():
    ok = True
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 1300, "height": 900})
        page.goto(BASE + "/index.html")
        for line in page.evaluate(PROBE_JS):
            print(f"::notice title=probe::{line[:300]}")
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
