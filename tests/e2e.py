"""End-to-end test: real browser, real GeoTIFF decoding, mocked STAC catalogue.

Run:  node tests/fixtures.mjs && node tests/serve.mjs 8765 &  python3 tests/e2e.py
"""
import json, os, re, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
sys.path.insert(0, ".")


def item(id_, date):
    bands = {"blue": "blue", "green": "green", "red": "red", "nir": "nir", "swir16": "swir", "scl": "scl"}
    return {
        "type": "Feature", "id": id_, "collection": "sentinel-2-l2a",
        "bbox": [119.59, 22.63, 120.59, 23.63],
        "properties": {"datetime": f"{date}T02:30:00Z", "eo:cloud_cover": 3, "proj:epsg": 32651, "s2:processing_baseline": "03.01"},
        "assets": {k: {"href": f"{BASE}/tests/fixtures/{'before' if id_.startswith('before') else 'after'}_{v}.tif"} for k, v in bands.items()},
    }


def stac_handler(route):
    body = json.loads(route.request.post_data or "{}")
    dt = body.get("datetime", "")
    start = dt.split("/")[0][:10]
    if start.startswith("2025"):
        feats = [item("after_scene", "2025-11-02")]
    else:
        feats = [item(f"before_scene_{start[:7]}", start[:8] + "05")]
    route.fulfill(status=200, content_type="application/json", body=json.dumps({"type": "FeatureCollection", "features": feats}))


def main():
    errors = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 1400, "height": 900}, accept_downloads=True, locale="en-US")
        page = ctx.new_page()
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route(re.compile(r"https://(tile\.openstreetmap|server\.arcgisonline|fonts\.|[a-d]\.basemaps).*"), lambda r: r.abort())
        page.route("https://earth-search.aws.element84.com/v1/search", stac_handler)
        page.goto(BASE + "/index.html")
        page.wait_for_selector("#preset option:nth-child(2)", state="attached")

        page.fill("#place", "23.13, 120.09")
        page.click("#searchForm button")
        page.fill("#dBefore", "2023-11-01")
        page.fill("#dAfter", "2025-11-01")
        page.click("#runBtn")
        page.wait_for_selector("#resultBody:not([hidden])", timeout=30000)
        changed = page.text_content("#rChanged")
        bars = page.text_content("#rBars")
        print("changed:", changed, "|", bars[:160])
        ha = float(changed.replace(" ha", "").replace(",", ""))
        assert 85 <= ha <= 115, f"expected ~100 ha changed, got {ha}"
        assert "New built / panel surface" in bars
        valid = page.evaluate("window.__gridsight.state.result.stats.validPct")
        assert 85 < valid < 100, f"cloud corner should be masked, valid={valid}"
        page.screenshot(path="tests/out_desktop.png", full_page=False)

        # hotspots: the 1 km block is one cluster of ~100 ha
        page.wait_for_selector("#rHot li")
        assert page.locator("#rHot li").count() == 1, page.locator("#rHot li").count()
        hot = page.text_content("#rHot li")
        print("hotspot:", hot.strip().replace("\n", " "))
        assert "New built" in hot
        page.click("#rHot button")
        # swipe clips the after image
        page.check("#layerSwipe")
        assert page.is_visible("#swipeSeg")
        page.fill("#swipe", "30")
        page.dispatch_event("#swipe", "input")
        clip = page.evaluate("[...document.querySelectorAll('.leaflet-image-layer')].map(e => e.style.clipPath).filter(Boolean)")
        assert clip == ["inset(0px 0px 0px 30%)"] or clip == ["inset(0 0 0 30%)"], clip
        page.check("#layerNone")
        # recent analyses remembered
        assert page.is_visible("#recentField")
        assert page.locator("#recent option").count() == 2
        # draw a rectangle by dragging on the map
        page.click("#drawBtn")
        box = page.locator("#map").bounding_box()
        page.mouse.move(box["x"] + 200, box["y"] + 150)
        page.mouse.down()
        page.mouse.move(box["x"] + 320, box["y"] + 260, steps=5)
        page.mouse.up()
        drawn = page.input_value("#bbox")
        print("drawn bbox:", drawn)
        assert page.get_attribute("#drawBtn", "aria-pressed") == "false"
        assert page.evaluate("window.__gridsight.state.bbox") is not None
        # GeoJSON includes the hotspot polygon
        geo = page.evaluate("""() => { const s = window.__gridsight.state; return s.result.hotspots.length }""")
        assert geo == 1

        for btn in ["#expCsv", "#expGeo", "#expPng"]:
            with page.expect_download() as d:
                page.click(btn)
            path = d.value.path()
            print("download", d.value.suggested_filename, open(path, "rb").read(60)[:40])

        page.click("#saveSiteBtn")
        page.fill("#fName", "Test farm")
        page.click("#siteForm button[value=save]")
        page.click('a[data-view="sites"]')
        page.wait_for_selector(".site")
        status = page.text_content(".site .status")
        print("site status:", status)
        assert "Change above threshold" in status
        assert page.is_visible("#alertBadge")

        page.click("#langBtn")
        assert page.text_content("#view-sites h2") == "監測場站", page.text_content("#view-sites h2")
        page.click('.site button[data-act="ack"]')
        assert page.is_hidden("#alertBadge")

        page.click('a[data-view="trends"]')
        page.fill("#sFrom", "2024-01")
        page.fill("#sTo", "2024-04")
        page.click("#seriesBtn")
        page.wait_for_function("document.querySelectorAll('#seriesTable tbody tr').length === 4", timeout=30000)
        print("trend rows ok")

        # reload keeps sites and language
        page.reload()
        page.click('a[data-view="sites"]')
        assert page.locator(".site").count() == 1
        assert page.text_content("#view-sites h2") == "監測場站"

        # share link restores area and dates
        page.goto(BASE + "/index.html#analyze?bbox=120.07,23.11,120.11,23.15&b=2023-11-01&a=2025-11-01")
        page.reload()
        assert page.input_value("#dBefore") == "2023-11-01"
        assert "120.07" in page.input_value("#bbox")

        m = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        mp = m.new_page()
        mp.on("pageerror", lambda e: errors.append("mobile: " + str(e)))
        mp.route(re.compile(r"https://(tile\.openstreetmap|server\.arcgisonline|fonts\.|[a-d]\.basemaps).*"), lambda r: r.abort())
        mp.goto(BASE + "/index.html")
        assert mp.is_hidden("#mapTools")
        mp.click("#toolToggle")
        assert mp.is_visible("#mapTools") and mp.is_visible("#layerChange")
        width = mp.evaluate("document.documentElement.scrollWidth")
        assert width <= 391, f"horizontal overflow on mobile: {width}"
        mp.screenshot(path="tests/out_mobile.png", full_page=True)

        sw = page.evaluate("navigator.serviceWorker.getRegistration().then(r => !!r)")
        print("service worker registered:", sw)
        assert sw
        mm = m.new_page()
        mm.on("pageerror", lambda e: errors.append("methods: " + str(e)))
        mm.goto(BASE + "/methods.html")
        assert "Method" in mm.text_content("h1:visible") or "方法" in mm.text_content("h1:visible")
        b.close()

    real = [e for e in errors if "net::ERR" not in e and "Failed to load resource" not in e]
    if real:
        print("CONSOLE ERRORS:", real)
        sys.exit(1)
    print("E2E PASS")


if __name__ == "__main__":
    main()
