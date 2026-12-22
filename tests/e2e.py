"""End-to-end test: real browser, real GeoTIFF decoding, mocked STAC catalogue.

Run:  node tests/fixtures.mjs && node tests/serve.mjs 8765 &  python3 tests/e2e.py
"""
import datetime, json, os, re, sys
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


def scene_list(prefix, start_year=2022):
    feats = []
    for i in range(48):
        y, m = start_year + i // 12, i % 12 + 1
        feats.append({"id": f"{prefix}{i}", "properties": {"datetime": f"{y}-{m:02d}-1{i % 9}T02:30:00Z", "eo:cloud_cover": (i * 37) % 100}})
    return feats


def stac_handler(route):
    body = json.loads(route.request.post_data or "{}")
    if "fields" in body:
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"features": scene_list("s")}))
        return
    dt = body.get("datetime", "")
    start = dt.split("/")[0][:10]
    # "One year ago" (the default baseline of imported sites) must be a before scene.
    age = (datetime.date.today() - datetime.date.fromisoformat(start)).days
    if start[:4] >= "2025" and not 300 <= age <= 400:
        feats = [item("after_scene", "2025-11-02")]
    else:
        feats = [item(f"before_scene_{start[:7]}", start[:8] + "05")]
    route.fulfill(status=200, content_type="application/json", body=json.dumps({"type": "FeatureCollection", "features": feats}))


def s1_item(id_, date):
    return {
        "type": "Feature", "id": id_, "collection": "sentinel-1-rtc", "bbox": [119.59, 22.63, 120.59, 23.63],
        "properties": {"datetime": f"{date}T10:00:00Z", "proj:epsg": 32651, "sat:relative_orbit": 142, "sat:orbit_state": "ascending"},
        "assets": {pol: {"href": f"{BASE}/tests/fixtures/{'before' if id_.startswith('b') else 'after'}_{pol}.tif"} for pol in ("vv", "vh")},
    }


def pc_handler(route):
    req = route.request
    if "/token/" in req.url:
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"token": "st=test", "msft:expiry": "2999-01-01T00:00:00Z"}))
        return
    body = json.loads(req.post_data or "{}")
    start = body.get("datetime", "").split("/")[0][:10]
    feats = [s1_item("after_s1", "2025-11-02")] if start[:4] >= "2025" else [s1_item("before_s1", "2023-11-03")]
    route.fulfill(status=200, content_type="application/json", body=json.dumps({"type": "FeatureCollection", "features": feats}))


def tap(pg, sel):
    """Open the menu or folded section around a control, then press it."""
    pg.locator(sel).first.evaluate("(e) => { for (let d = e.parentElement; d; d = d.parentElement) if (d.tagName === 'DETAILS') d.open = true; }")
    pg.locator(sel).first.click()


def unfold(pg):
    pg.evaluate("document.querySelectorAll('details.fold').forEach((d) => { d.open = true; })")


def main():
    errors = []
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 1400, "height": 900}, accept_downloads=True, locale="en-US", permissions=["clipboard-read", "clipboard-write"])
        page = ctx.new_page()
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route(re.compile(r"https://(tile\.openstreetmap|server\.arcgisonline|fonts\.|[a-d]\.basemaps).*"), lambda r: r.abort())
        # answered, not blocked: the stylesheet's own onload has to run (it was broken once and nothing noticed)
        page.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(status=200, content_type="text/css", body="body{}"))
        page.route("https://earth-search.aws.element84.com/v1/search", stac_handler)
        page.route("https://planetarycomputer.microsoft.com/api/**", pc_handler)
        page.route("https://photon.komoot.io/**", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"features": [{"properties": {"name": "Yancheng Road", "district": "Yancheng", "city": "Tainan"}}]}) if "/reverse" in r.request.url else json.dumps({"features": [
            {"geometry": {"coordinates": [120.68, 24.14]}, "properties": {"name": "Taichung", "country": "Taiwan"}},
            {"geometry": {"coordinates": [120.09, 23.13]}, "properties": {"name": "Qigu", "city": "Tainan", "country": "Taiwan"}}]})))
        page.goto(BASE + "/index.html")
        page.wait_for_selector("#preset option:nth-child(2)", state="attached")
        page.wait_for_function("document.querySelector('link[rel=stylesheet][href*=\"fonts.googleapis\"]').media === 'all'", timeout=8000)
        assert page.locator(".story").count() == 5 and page.is_visible("#stories")
        page.wait_for_function("[...document.querySelectorAll('.story video')].some(v => !v.paused)", timeout=8000)
        page.click("#storiesClose"); assert page.is_hidden("#stories") and page.evaluate("[...document.querySelectorAll('.story video')].every(v => v.paused)")
        assert page.is_visible("#runBtn") and page.is_hidden("#win") and page.is_hidden("#bbox"), "expert fields start folded"
        unfold(page)
        assert page.evaluate("typeof window.Chart") == "undefined", "Chart.js should load lazily"

        # searching a name says which place was used and offers the others
        pf = ctx.new_page(); pf.on("pageerror", lambda e: errors.append(str(e)))
        pf.goto(BASE + "/index.html#analyze"); pf.wait_for_selector("#preset option:nth-child(2)", state="attached")
        pf.route("https://nominatim.openstreetmap.org/search**", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps([
            {"lat": "23.11", "lon": "120.275", "display_name": "Fab 14, A Road, Xinshi, Tainan, 744, Taiwan"}, {"lat": "23.12", "lon": "120.255", "display_name": "Fab 18 <b>x</b>, B Road, Shanhua, Tainan, 744, Taiwan"}])))
        pf.fill("#place", "Fab"); pf.click("#searchForm button"); pf.wait_for_selector("#found:not([hidden])")
        assert "Fab 14, Xinshi, Tainan" in pf.text_content("#found p") and pf.locator("#found b").count() == 0
        pf.click("#found [data-k]"); assert "Fab 18" in pf.text_content("#found p") and abs(pf.evaluate("window.__gridsight.state.bbox[1]") - 23.106) < .01
        # slow suggestions that arrive after Search was pressed must not open over the page
        import time as _time
        pf.route("https://photon.komoot.io/api/**", lambda r: (_time.sleep(1), r.fulfill(status=200, content_type="application/json", body=json.dumps({"features": [{"geometry": {"coordinates": [120, 23]}, "properties": {"name": "Fabric Lane"}}]}))))
        pf.fill("#place", "Fabri"); pf.wait_for_timeout(500); pf.click("#searchForm button"); pf.wait_for_timeout(1800)
        assert pf.is_hidden("#suggest"), "late suggestions stay closed"
        pf.close()

        # place suggestions
        page.fill("#place", "Taich")
        page.wait_for_selector("#suggest li")
        assert page.locator("#suggest li").count() == 2
        page.keyboard.press("ArrowDown")
        page.keyboard.press("ArrowDown")
        page.keyboard.press("Enter")
        assert page.is_hidden("#suggest")
        assert page.input_value("#place") == "Qigu, Taiwan"
        assert "120.0" in page.input_value("#bbox"), page.input_value("#bbox")

        assert page.is_visible("#tryBtn")
        page.click('.chip[data-q="2"]')
        exp = page.input_value("#dAfter")
        assert page.input_value("#dBefore") == str(int(exp[:4]) - 2) + exp[4:], (page.input_value("#dBefore"), exp)
        page.fill("#place", "23.13, 120.09")
        page.click("#searchForm button")
        page.fill("#dBefore", "2023-11-01")
        page.fill("#dAfter", "2025-11-01")
        page.click("#runBtn")
        page.wait_for_selector("#resultBody:not([hidden])", timeout=30000)
        changed = page.text_content("#rChanged")
        bars = page.text_content("#rBars")
        print("changed:", changed, "|", bars[:160])
        assert page.locator("#rConf .lvl").count() == 1
        print("confidence:", page.text_content("#rConf .lvl"), "|", page.text_content("#rConf"))
        summ = page.text_content("#rSummary")
        print("summary:", summ)
        assert "newly built" in summ and "football pitches" in summ and "5 Oct 2023" in summ, summ
        assert page.locator("#stage canvas").count() == 3 and page.locator("#stageNav [aria-pressed=true]").count() == 1
        first = page.get_attribute("#stage", "data-s"); page.wait_for_function(f"document.getElementById('stage').dataset.s !== '{first}'", timeout=5000)
        page.click("#capBefore"); page.wait_for_timeout(1800)
        assert page.get_attribute("#stage", "data-s") == "0", "picking a photo stops the loop"
        assert page.locator(".scan").count() == 0, "scan beam is removed afterwards"
        ha = float(changed.replace(" hectares", "").replace(",", ""))
        assert 85 <= ha <= 115, f"expected ~100 ha changed, got {ha}"
        assert "New buildings or panels" in bars
        assert page.locator(".spot").count() == 1 and page.is_hidden("#tryFive")
        href = page.get_attribute(".spot a", "href"); assert "google.com/maps/@" in href and "noopener" in page.get_attribute(".spot a", "rel"), href
        px = page.evaluate("[...document.querySelectorAll('.spot canvas')].map(c => [...c.getContext('2d').getImageData(160,160,1,1).data].join())")
        assert px[0] != px[1], "the close-up shows a difference"
        assert page.evaluate("getComputedStyle(document.getElementById('proFold')).display") == "block"
        valid = page.evaluate("window.__gridsight.state.result.stats.validPct")
        assert 85 < valid < 100, f"cloud corner should be masked, valid={valid}"
        page.screenshot(path="tests/out_desktop.png", full_page=False)

        # scene strip: dots for available scenes, drag handle A to pick an earlier clear scene
        page.wait_for_selector("#strip:not([hidden]) #stripSvg circle")
        n_dots = page.locator("#stripSvg circle").count()
        print("strip dots:", n_dots)
        assert n_dots >= 30
        before_after = page.input_value("#dAfter")
        page.locator("#stripBox").scroll_into_view_if_needed(); page.wait_for_timeout(200)
        bb = page.locator("#stripBox").bounding_box()
        page.mouse.move(bb["x"] + bb["width"] - 9, bb["y"] + 50)
        page.mouse.down()
        page.mouse.move(bb["x"] + bb["width"] * 0.8, bb["y"] + 50, steps=4)
        page.mouse.up()
        picked = page.input_value("#dAfter")
        print("strip picked after:", before_after, "->", picked)
        assert picked != before_after and page.input_value("#win") == "5"
        page.fill("#dAfter", "2025-11-01")
        page.fill("#win", "20")

        # hotspots: the 1 km block is one cluster of ~100 ha
        page.wait_for_selector("#rHot li")
        assert page.locator("#rHot li").count() == 1, page.locator("#rHot li").count()
        hot = page.text_content("#rHot li")
        print("hotspot:", hot.strip().replace("\n", " "))
        assert "New buildings" in hot
        page.click("#rHot button")
        # blink comparator alternates before/after
        page.check("#layerBlink")
        assert page.is_visible("#blinkSeg")
        seen = set()
        for _ in range(6):
            seen.add(page.text_content("#mapStat b"))
            page.wait_for_timeout(400)
        print("blink dates:", sorted(seen))
        assert len(seen) == 2, seen
        page.check("#layerNone")
        # recent analyses remembered
        assert page.is_visible("#recentField")
        assert page.locator("#recent option").count() == 2
        # draw a rectangle by dragging on the map
        page.click("#drawBtn")
        page.wait_for_function("document.getElementById('map').getBoundingClientRect().top >= 0"); page.wait_for_timeout(500)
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
        assert page.evaluate("Array.isArray(window.__gridsight.state.result.rawHotspots)"), "worker result missing hotspots"
        newpv = page.evaluate("window.__gridsight.state.result.stats.newPvHa")
        print("new solar ha:", newpv)
        assert 85 <= newpv <= 115, newpv
        n_layers = page.locator(".leaflet-image-layer").count()
        assert page.is_hidden("#layerPv"), "no panel figures for a place not marked as solar"
        page.evaluate("document.getElementById('layerPv').closest('label').hidden = false")
        page.check("#layerPv")
        assert page.locator(".leaflet-image-layer").count() == n_layers + 1
        page.uncheck("#layerPv")
        full_pixels = page.evaluate("window.__gridsight.state.result.stats.pixels")

        # polygon drawing limits the analysis to the shape
        page.click("#polyBtn")
        page.wait_for_function("document.getElementById('map').getBoundingClientRect().top >= 0"); page.wait_for_timeout(500)
        box = page.locator("#map").bounding_box()
        cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        for dx, dy in [(-60, -60), (60, -60), (60, 60), (-60, 60)]:
            page.mouse.click(cx + dx, cy + dy)
            page.wait_for_timeout(250)
        assert "4" in page.text_content("#polyBtn"), page.text_content("#polyBtn")
        page.click("#polyDone")
        assert page.evaluate("window.__gridsight.state.polygon.length") == 4
        page.click("#runBtn")
        page.wait_for_function("window.__gridsight.state.result && window.__gridsight.state.result.polygon")
        poly_pixels = page.evaluate("window.__gridsight.state.result.stats.pixels")
        print("pixels full vs polygon:", full_pixels, poly_pixels)
        assert 0 < poly_pixels < full_pixels
        # catalogue failure shows retry and (for optical "no scene") radar fallback
        page.route("https://earth-search.aws.element84.com/v1/search", lambda r: r.fulfill(status=200, content_type="application/json", body='{"features": []}'))
        page.route("https://planetarycomputer.microsoft.com/api/stac/v1/search", lambda r: r.fulfill(status=200, content_type="application/json", body='{"features": []}') if "sentinel-2" in (r.request.post_data or "") else pc_handler(r))
        page.click("#runBtn")
        page.wait_for_selector("#errActions:not([hidden])")
        assert page.is_visible("#radarBtn"), "radar fallback should be offered"
        page.unroute("https://earth-search.aws.element84.com/v1/search")
        page.unroute("https://planetarycomputer.microsoft.com/api/stac/v1/search")
        page.route("https://earth-search.aws.element84.com/v1/search", stac_handler)
        page.evaluate("window.__gridsight.state.result = null")
        page.click("#retryBtn")
        page.wait_for_function("window.__gridsight.state.result && !document.querySelector('#runBtn').disabled && document.querySelector('#errActions').hidden")
        assert "clear over area" in page.text_content("#rKv")

        # radar mode (Sentinel-1) through the mocked Planetary Computer
        page.fill("#place", "23.13, 120.09")
        page.click("#searchForm button")
        page.select_option("#source", "radar")
        page.click("#runBtn")
        page.wait_for_function("window.__gridsight.state.result && window.__gridsight.state.result.mode === 'radar'", timeout=30000)
        rs = page.evaluate("window.__gridsight.state.result.stats")
        print("radar increase ha:", round(rs["byClassHa"]["radarUp"], 1))
        assert 85 <= rs["byClassHa"]["radarUp"] <= 125, rs
        assert "Something added" in page.text_content("#rBars")
        page.select_option("#source", "optical")
        page.fill("#place", "23.13, 120.09")
        page.click("#searchForm button")
        assert page.evaluate("window.__gridsight.state.polygon") is None
        page.click("#runBtn")
        page.wait_for_function("window.__gridsight.state.result && !window.__gridsight.state.result.polygon")

        for btn in ["#expCsv", "#expGeo", "#expPng"]:
            with page.expect_download() as d:
                page.click(btn)
            path = d.value.path()
            print("download", d.value.suggested_filename, open(path, "rb").read(60)[:40])

        # share: a picture card with a link that opens on the result
        page.evaluate("() => { navigator.canShare = () => true; navigator.share = async (d) => { window.shared = d; const b = await createImageBitmap(d.files[0]); window.sharedSize = [b.width, b.height, d.files[0].size]; }; }")
        tap(page, "#copyLink"); page.wait_for_function("window.sharedSize")
        print("share card:", page.evaluate("sharedSize"), page.evaluate("shared.text")[-90:])
        assert page.evaluate("sharedSize")[:2] == [1080, 1350]
        assert "&go=1" in page.evaluate("shared.text") and "newly built" in page.evaluate("shared.text")
        page.evaluate("async () => { const u = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(shared.files[0]); }); window.sharedPng = u; }")
        import base64
        open("tests/out_share.png", "wb").write(base64.b64decode(page.evaluate("sharedPng").split(",")[1]))
        p5 = ctx.new_page(); p5.on("pageerror", lambda e: errors.append("shared link: " + str(e)))
        p5.route(re.compile(r"https://(tile\.openstreetmap|server\.arcgisonline|fonts\.|[a-d]\.basemaps).*"), lambda r: r.abort())
        p5.route("https://earth-search.aws.element84.com/v1/search", stac_handler); p5.route("https://photon.komoot.io/**", lambda r: r.abort())
        p5.goto(page.evaluate("shared.text.split(' ').pop()")); p5.wait_for_selector("#resultBody:not([hidden])", timeout=30000); p5.close()
        page.click("#saveSiteBtn")
        page.wait_for_function("document.getElementById('fName').value === 'Yancheng, Tainan'")  # named after what is there
        page.fill("#fName", "Test farm")
        page.click("#siteForm button[value=save]")
        page.click('a[data-view="sites"]')
        page.wait_for_selector(".site")
        status = page.text_content(".site .status")
        print("site status:", status)
        assert "newly built since" in status, status
        assert page.is_visible("#alertBadge")

        # share the site list by link and import it in a fresh browser
        tap(page, "#shareSites")
        link = page.evaluate("navigator.clipboard.readText()")
        print("share link:", link[:80])
        assert "#sites?share=" in link
        c2 = b.new_context(locale="en-US")
        p2 = c2.new_page()
        p2.on("pageerror", lambda e: errors.append("share: " + str(e)))
        p2.route(re.compile(r"https://(tile\.openstreetmap|server\.arcgisonline|fonts\.|[a-d]\.basemaps).*"), lambda r: r.abort())
        p2.goto(link)
        p2.wait_for_selector("#shareDlg[open]")
        assert "Test farm" in p2.text_content("#shareList")
        p2.click("#shareDlg button[value=yes]")
        p2.wait_for_selector(".site")
        assert p2.locator(".site").count() == 1
        assert p2.evaluate("location.hash") == "#sites"
        c2.close()

        # edit the site, then delete and undo
        tap(page, '.site button[data-act="edit"]')
        page.fill("#fName", "Test farm 2")
        page.fill("#fThr", "50")
        page.click("#siteForm button[value=save]")
        page.wait_for_function("document.querySelector('.site h3 span').textContent === 'Test farm 2'")
        tap(page, '.site button[data-act="del"]')
        assert page.locator(".site").count() == 0
        page.click("#toastAct")
        page.wait_for_selector(".site")
        assert page.text_content(".site h3 span") == "Test farm 2"
        tap(page, '.site button[data-act="edit"]')
        page.fill("#fName", "Test farm")
        page.fill("#fThr", "5")
        page.click("#siteForm button[value=save]")
        page.wait_for_function("document.querySelector('.site h3 span').textContent === 'Test farm'")
        page.click('.site details.more summary')
        with ctx.expect_page() as rp:
            page.click('.site button[data-act="report"]')
        rep = rp.value
        rep.wait_for_load_state()
        assert "Test farm" in rep.text_content("h1")
        assert rep.locator(".imgs img").count() == 3
        assert rep.locator("svg circle").count() >= 1
        print("report ok:", rep.title())
        rep.close()
        # command palette: Ctrl+K, fuzzy search, Enter runs the command
        page.keyboard.press("Control+k")
        page.wait_for_selector("#cmdDlg[open]")
        page.keyboard.type("mnth by")
        assert "Month by month" in page.text_content("#cmd0"), page.text_content("#cmdList")
        page.keyboard.press("Enter")
        page.wait_for_selector("#view-trends", state="visible")
        page.keyboard.press("Control+k")
        page.keyboard.type("topaz")
        page.keyboard.press("Enter")
        page.wait_for_selector("#view-analyze", state="visible")
        assert "Topaz" in page.locator("#preset option:checked").text_content()
        page.keyboard.press("1")
        page.wait_for_selector("#view-analyze", state="visible")
        page.keyboard.press("2")
        page.wait_for_selector("#view-sites", state="visible")

        page.locator("#langSel").evaluate("(e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }", "zh")
        assert page.text_content("#view-sites h2") == "我的地點", page.text_content("#view-sites h2")
        page.locator("#langSel").evaluate("(e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }", "ja")
        assert page.text_content("#view-sites h2") == "マイ地点"
        page.locator("#langSel").evaluate("(e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }", "es")
        assert page.text_content("#view-sites h2") == "Mis lugares"
        page.locator("#langSel").evaluate("(e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }", "zh")
        tap(page, '.site button[data-act="ack"]')
        assert page.is_hidden("#alertBadge")
        # only one analysis at a time: a second check while one runs is refused with a message
        page.evaluate("window.__gridsight.state.abort = new AbortController()")
        n0 = page.evaluate("window.__gridsight.store.sites[0].history.length")
        tap(page, '.site button[data-act="check"]')
        page.wait_for_selector("#toast:not([hidden])")
        assert "還在進行" in page.text_content("#toastMsg"), page.text_content("#toastMsg")
        page.evaluate("window.__gridsight.state.abort = null")
        assert page.evaluate("window.__gridsight.store.sites[0].history.length") == n0
        # the same change does not alert again after it was dismissed
        n_hist = page.evaluate("window.__gridsight.store.sites[0].history.length")
        tap(page, '.site button[data-act="check"]')
        page.wait_for_function(f"window.__gridsight.store.sites[0].history.length > {n_hist}", timeout=30000)
        assert page.evaluate("window.__gridsight.store.sites[0].alert") is False
        assert page.is_hidden("#alertBadge")
        print("re-check after dismiss: no repeat alert, ackPct", page.evaluate("window.__gridsight.store.sites[0].ackPct"))

        tap(page, 'a[data-view="trends"]')
        page.fill("#sFrom", "2024-01")
        page.fill("#sTo", "2024-04")
        page.click("#seriesBtn")
        page.wait_for_function("document.querySelectorAll('#seriesTable tbody tr').length === 4", timeout=30000)
        page.wait_for_function("typeof window.Chart === 'function'")
        print("trend rows ok, chart loaded lazily")
        page.wait_for_selector("#tlCard:not([hidden])")
        page.click("#tlPlay")
        page.wait_for_timeout(1000)
        assert page.locator(".leaflet-image-layer").count() >= 1
        lbl1 = page.text_content("#tlLabel")
        page.wait_for_timeout(900)
        assert page.text_content("#tlLabel") != lbl1, "time-lapse should advance"
        page.click("#tlPlay")
        with page.expect_download(timeout=20000) as dv:
            page.click("#tlVideo")
        vid = dv.value
        size = len(open(vid.path(), "rb").read())
        print("time-lapse video:", vid.suggested_filename, size, "bytes")
        assert size > 1000
        # radar trend
        page.select_option("#sSource", "radar")
        page.click("#seriesBtn")
        page.wait_for_function("document.querySelector('#seriesTable th:nth-child(4)')?.textContent === 'VV dB' && document.querySelectorAll('#seriesTable tbody tr').length === 4", timeout=30000)
        print("radar trend:", page.text_content("#seriesTable tbody tr td:nth-child(4)"))
        page.select_option("#sSource", "optical")

        # reload keeps sites and language
        page.reload()
        page.click('a[data-view="sites"]')
        assert page.locator(".site").count() == 1
        assert page.text_content("#view-sites h2") == "我的地點"

        # share link restores area and dates
        page.goto(BASE + "/index.html#analyze?bbox=120.07,23.11,120.11,23.15&b=2023-11-01&a=2025-11-01")
        page.reload()
        assert page.input_value("#dBefore") == "2023-11-01"
        assert "120.07" in page.input_value("#bbox")

        # guided tour from the command palette: 4 steps, keyboard navigation, remembered when done
        page.locator("#langSel").evaluate("(e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }", "en")
        page.keyboard.press("Control+k")
        page.keyboard.type("show me around")
        page.keyboard.press("Enter")
        page.wait_for_selector("#tour:not([hidden])")
        steps = []
        for _ in range(4):
            page.wait_for_timeout(250)
            steps.append(page.text_content("#tourTitle"))
            page.keyboard.press("ArrowRight")
        print("tour:", steps)
        assert len(set(steps)) == 3 and page.is_hidden("#tour")
        assert page.evaluate("JSON.parse(localStorage.getItem('gridsight.v1')).settings.toured") is True

        # construction timeline: looks back from the baseline, finds when building began, survives a reload
        def dated(route):
            body = json.loads(route.request.post_data or "{}")
            if "fields" in body:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"features": []})); return
            a, z = [datetime.date.fromisoformat(x[:10]) for x in body["datetime"].split("/")]
            mid = (a + (z - a) / 2).isoformat()
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"type": "FeatureCollection", "features": [item(("after_" if mid >= "2022" else "before_") + mid, mid)]}))
        c4 = b.new_context(viewport={"width": 390, "height": 844}, locale="en-US")
        p4 = c4.new_page()
        p4.on("pageerror", lambda e: errors.append("timeline: " + str(e)))
        p4.route(re.compile(r"https://(tile\.openstreetmap|server\.arcgisonline|fonts\.|[a-d]\.basemaps).*"), lambda r: r.abort())
        p4.route("https://earth-search.aws.element84.com/v1/search", dated)
        p4.goto(BASE + "/index.html#sites")
        p4.click("#starterFleet"); p4.locator(".site h3 a", has_text="Qigu").click()
        p4.wait_for_selector("#bdRun")
        assert p4.is_hidden("#bdBody")
        p4.click("#bdRun"); p4.wait_for_function("document.getElementById('bdRun').textContent === 'Cancel'")
        p4.click("#bdRun"); p4.wait_for_function("document.getElementById('bdRun').textContent === 'Show me'", timeout=20000)
        p4.click("#bdRun"); p4.wait_for_selector("#bdBody", state="visible", timeout=90000)
        said = p4.text_content("#bdText"); print("timeline:", said)
        assert re.search(r"Building began between \d+ \w+ (2020|2021) and \d+ \w+ 2022", said) and "mostly stopped" in said, said
        assert p4.locator("#bdChart circle").count() >= 8
        p4.goto(BASE + "/index.html#sites"); p4.reload(); p4.locator(".site h3 a", has_text="Qigu").click()
        p4.wait_for_function("document.getElementById('bdCanvas').width > 200")
        p4.wait_for_timeout(500)
        late = p4.text_content("#bdHa"); p4.focus("#bdRange"); p4.keyboard.press("Home")
        assert p4.text_content("#bdHa").startswith("0.0 ha built") and "not confirmed" not in p4.text_content("#bdHa") and late != "0.0 ha built", (late, p4.text_content("#bdHa"))
        p4.click("#bdPlay"); p4.wait_for_function("document.getElementById('bdPlay').textContent === 'Play' && document.getElementById('bdRange').value === document.getElementById('bdRange').max", timeout=20000)
        assert p4.evaluate("document.documentElement.scrollWidth") <= 390
        p4.locator("#buildCard").screenshot(path="tests/out_timeline.png")
        p4.click("#bdVideo"); p4.wait_for_selector("#bdClip:not([hidden])", timeout=60000)
        p4.wait_for_function("document.getElementById('bdClipV').videoWidth === 1080 && document.getElementById('bdClipV').currentTime > 0.5", timeout=15000)
        with p4.expect_download() as dl: p4.click("#bdClipSave")
        import os; size = os.path.getsize(dl.value.path()); print("clip:", dl.value.suggested_filename, size); assert size > 30000
        dl.value.save_as("/tmp/clip" + dl.value.suggested_filename[-5:].lstrip("e"))
        # from a result straight to the story
        p4.goto(BASE + "/index.html#analyze"); p4.fill("#place", "23.131, 120.092"); p4.click("#searchForm button"); p4.wait_for_timeout(300); p4.click("[data-q='5']"); p4.click("#runBtn")
        p4.wait_for_selector("#storyBtn:not([hidden])", timeout=30000); p4.click("#storyBtn")
        p4.wait_for_function("location.hash.startsWith('#site?id=') && document.getElementById('bdBody').offsetHeight > 0", timeout=90000)
        c4.close()

        # fleet: example fleet, KPIs, map markers, check a site → thumbnail + numbers
        c3 = b.new_context(viewport={"width": 1300, "height": 1000}, locale="en-US")
        p3 = c3.new_page()
        p3.on("pageerror", lambda e: errors.append("fleet: " + str(e)))
        p3.route(re.compile(r"https://(tile\.openstreetmap|server\.arcgisonline|fonts\.|[a-d]\.basemaps).*"), lambda r: r.abort())
        p3.route("https://earth-search.aws.element84.com/v1/search", stac_handler)
        p3.goto(BASE + "/index.html#sites")
        p3.click("#starterFleet")
        p3.wait_for_selector(".site")
        assert p3.locator(".site").count() == 3
        assert p3.locator(".kpi").count() == 5
        assert p3.locator("path.leaflet-interactive").count() >= 3, "fleet markers"
        qigu = p3.locator(".site", has_text="Qigu")
        qigu.locator('button[data-act="check"]').click()
        p3.wait_for_function("document.querySelector('.site img.thumb')", timeout=30000)
        p3.goto(BASE + "/index.html#sites")
        p3.wait_for_selector(".site img.thumb")
        print("fleet kpis:", p3.text_content("#kpis").replace("\n", " ")[:160])
        assert p3.locator("#feed li").count() >= 1, "activity feed"
        p3.locator(".site h3 a", has_text="Qigu").click()
        p3.wait_for_selector("#view-site:not([hidden])")
        assert "Qigu" in p3.text_content("#dsName")
        assert p3.locator("#dsKpis .kpi").count() == 5
        assert p3.locator("#dsChart svg").count() == 0, "one update is not a trend"
        assert p3.locator("#dsTable tbody tr").count() >= 1
        assert p3.get_attribute('.tabs a[data-view="sites"]', "aria-current") == "page"
        p3.click('#dsActions button[data-dact="check"]')
        p3.wait_for_function("document.querySelectorAll('#dsTable tbody tr').length >= 2", timeout=30000)
        assert p3.locator("#dsChart svg circle").count() >= 2, "two updates draw a chart"
        assert p3.locator("#toolToggle").evaluate("(e) => getComputedStyle(e).display") == "none"
        p3.screenshot(path="tests/out_dossier.png", full_page=True)
        p3.click(".back")
        p3.wait_for_selector("#view-sites:not([hidden])")
        # check all due: the button turns into Stop while running, and a summary follows
        p3.click("#checkAllBtn")
        p3.wait_for_function("document.querySelector('#checkAllBtn').textContent === 'Stop' || document.querySelector('#sitesMsg').textContent.includes('Updated')")
        p3.wait_for_function("document.querySelector('#sitesMsg').textContent.includes('Updated')", timeout=120000)
        assert p3.text_content("#checkAllBtn") == "Update all", p3.text_content("#checkAllBtn")
        print("check all:", p3.text_content("#sitesMsg"))
        with c3.expect_page() as fr:
            tap(p3, "#fleetReport")
        fpage = fr.value
        fpage.wait_for_load_state()
        assert fpage.locator("section.site").count() == 3, fpage.locator("section.site").count()
        print("fleet report:", fpage.title())
        fpage.close()
        # export the fleet as a spreadsheet table
        p3.click("#exportMenu summary")
        with p3.expect_download() as dl:
            tap(p3, "#exportFleetCsv")
        with open(dl.value.path(), encoding="utf-8-sig") as fh:
            fleet_csv = fh.read()
        assert fleet_csv.startswith("name,type,status,mode,latitude,longitude"), fleet_csv[:80]
        assert fleet_csv.count("\n") == 4, fleet_csv
        assert not p3.evaluate("document.querySelector('#exportMenu').open")
        print("fleet csv:", fleet_csv.splitlines()[1][:100])
        before_n = p3.locator("#sitesList .site").count()
        p3.set_input_files("#importFile", files=[{"name": "plants.csv", "mimeType": "text/csv", "buffer": b"name,type,lat,lon\nImported PV,solar,23.133,120.087\nNo loc,wind,,\n"}])
        p3.wait_for_function(f"document.querySelectorAll('#sitesList .site').length === {before_n + 1}")
        assert "1" in p3.text_content("#sitesMsg"), p3.text_content("#sitesMsg")
        print("csv import:", p3.text_content("#sitesMsg"))
        # importing the same file again adds no copies
        p3.set_input_files("#importFile", files=[{"name": "plants.csv", "mimeType": "text/csv", "buffer": b"name,type,lat,lon\nImported PV,solar,23.133,120.087\n"}])
        p3.wait_for_function("document.querySelector('#sitesMsg').textContent.includes('already in your list')")
        assert p3.locator("#sitesList .site").count() == before_n + 1
        print("csv re-import:", p3.text_content("#sitesMsg"))
        # status filter chips: show only never-checked sites, then all again
        p3.wait_for_selector("#statusChips button[data-st='all'][aria-pressed='true']")
        n_new = int(p3.text_content("#statusChips button[data-st='new'] b"))
        p3.click("#statusChips button[data-st='new']")
        assert p3.locator("#sitesList .site").count() == n_new, (n_new, p3.locator("#sitesList .site").count())
        assert "Showing" in p3.text_content("#filterCount")
        marked = p3.locator("path.leaflet-interactive").count() + sum(int(x) for x in p3.locator(".cluster b").all_inner_texts())
        assert marked == n_new, ("map markers follow the filter", marked, n_new)
        p3.click("#statusChips button[data-st='new']")
        assert p3.locator("#sitesList .site").count() == before_n + 1
        print("status filter: new =", n_new)
        p3.wait_for_selector("#view-sites:not([hidden])")
        unfold(p3)
        p3.check("#autoCheck")
        assert p3.evaluate("JSON.parse(localStorage.getItem('gridsight.v1')).settings.autoCheck") is True
        assert p3.locator("#dueDays option").count() == 3
        p3.select_option("#dueDays", "30")
        assert p3.evaluate("JSON.parse(localStorage.getItem('gridsight.v1')).settings.dueDays") == 30
        assert p3.input_value("#dueDays") == "30"
        # an imported site has a baseline and can really be checked; its name is never treated as HTML
        p3.locator(".site", has_text="Imported PV").locator('[data-act="check"]').click()
        p3.wait_for_function("[...document.querySelectorAll('.site')].some((x) => x.textContent.includes('Imported PV') && x.querySelector('img.thumb'))", timeout=30000)
        total = p3.evaluate("__gridsight.store.sites.length")
        many = "name,type,lat,lon\n<img src=x onerror=window.pwned=1>,solar,10,10\n" + "".join(f"Plant {i},{['solar','wind','coal','bess'][i % 4]},{23.128 + i * .0001:.4f},{120.088 + i * .0001:.4f}\n" for i in range(60))
        p3.set_input_files("#importFile", files=[{"name": "many.csv", "mimeType": "text/csv", "buffer": many.encode()}])
        p3.wait_for_function(f"__gridsight.store.sites.length === {total + 61}")
        assert p3.locator("#sitesList .site").count() == 24
        p3.click("#moreSites")
        assert p3.locator("#sitesList .site").count() == 48
        assert p3.locator(".leaflet-marker-icon.cluster").count() >= 1, "clusters"
        p3.fill("#siteFilter", "onerror"); p3.wait_for_timeout(200)
        p3.locator("path.leaflet-interactive").first.hover(force=True); p3.wait_for_timeout(300)
        assert p3.locator(".leaflet-tooltip").count() == 1 and p3.evaluate("window.pwned") is None, "site names are escaped"
        p3.fill("#siteFilter", "Plant 5"); p3.select_option("#siteSort", "name")
        assert p3.locator("#sitesList h3 a").all_inner_texts()[:2] == ["Plant 5", "Plant 50"]
        p3.fill("#siteFilter", "")
        p3.screenshot(path="tests/out_fleet.png", full_page=True)
        c3.close()

        m = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        mp = m.new_page()
        mp.on("pageerror", lambda e: errors.append("mobile: " + str(e)))
        mp.route(re.compile(r"https://(tile\.openstreetmap|server\.arcgisonline|fonts\.|[a-d]\.basemaps).*"), lambda r: r.abort())
        mp.goto(BASE + "/index.html")
        # the tab bar stays at the bottom on every page
        for v in ("sites", "analyze", "trends"):
            mp.evaluate(f"location.hash = '#{v}'"); mp.wait_for_timeout(200)
            assert abs(mp.evaluate("innerHeight - document.querySelector('.tabs').getBoundingClientRect().bottom")) < 2, v
        mp.evaluate("location.hash = '#analyze'"); mp.wait_for_timeout(200)
        # bottom sheet: map fills the screen, sheet snaps peek/half/full
        h_half = mp.evaluate("document.getElementById('panel').offsetHeight")
        g = mp.locator("#sheetGrab").bounding_box()
        mp.mouse.move(g["x"] + g["width"] / 2, g["y"] + 10)
        mp.mouse.down()
        mp.mouse.move(g["x"] + g["width"] / 2, g["y"] - 300, steps=6)
        mp.mouse.up()
        mp.wait_for_timeout(400)
        h_full = mp.evaluate("document.getElementById('panel').offsetHeight")
        mp.locator("#sheetGrab").click()
        mp.wait_for_timeout(400)
        h_peek = mp.evaluate("document.getElementById('panel').offsetHeight")
        print("sheet heights half/full/peek:", h_half, h_full, h_peek)
        assert h_full > h_half > h_peek
        map_h = mp.evaluate("document.querySelector('.mapwrap').offsetHeight")
        assert map_h > 500, map_h
        assert mp.is_hidden("#mapTools")
        assert mp.is_hidden("#toolToggle"), "nothing to show before a result"
        mp.evaluate("document.body.classList.add('has-result')")
        mp.click("#storiesClose", timeout=3000) if mp.is_visible("#storiesClose") else mp.evaluate("document.getElementById('storiesClose').click()")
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
        assert "How it works" in mm.text_content("h1:visible") or "怎麼算" in mm.text_content("h1:visible")
        b.close()

    real = [e for e in errors if "net::ERR" not in e and "Failed to load resource" not in e]
    if real:
        print("CONSOLE ERRORS:", real)
        sys.exit(1)
    print("E2E PASS")


if __name__ == "__main__":
    main()
