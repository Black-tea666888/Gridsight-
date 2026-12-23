"""Drives the energy map with outside hosts blocked: drawing, time, layers, picking, nearby, ranking, links."""
import os, re
from playwright.sync_api import sync_playwright
B = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"]); errors = []
    c = b.new_context(viewport={"width": 390, "height": 844}, locale="en-GB", has_touch=True, is_mobile=True, service_workers="block"); g = c.new_page(); g.on("pageerror", lambda e: errors.append(str(e)))
    g.route(re.compile(r"https://.*"), lambda r: r.abort())
    g.route("https://nominatim.openstreetmap.org/**", lambda r: r.fulfill(status=200, content_type="application/json", body='[{"lat":"24.03","lon":"120.45","display_name":"<b>Fangyuan</b>, Changhua","boundingbox":["24.0","24.1","120.4","120.5"]}]'))
    g.goto(B + "/index.html"); g.evaluate("localStorage.setItem('gridsight.energy','{\"seen\":1}')"); g.reload(); g.evaluate("window.__energy.ready.then(() => 1)")
    n = lambda: int(re.sub(r"\D", "", g.text_content("#num")))
    now = n(); assert now > 1_700_000, now
    g.evaluate("window.__energy.setTime(0)"); old = n(); assert old < now and g.text_content("#when") == "By 2017", (old, g.text_content("#when"))
    g.click("#play"); g.wait_for_timeout(1500); assert n() > old; g.click("#play"); g.evaluate("window.__energy.setTime(29)")
    g.click('[data-k="offshore"]'); assert n() == 15100 and g.text_content("#numL") == "Wind at sea"
    g.click('[data-k="offshore"]'); assert n() == now, "pressing the last one again shows everything"
    g.fill("#q", "Fangyuan"); g.press("#q", "Enter"); g.wait_for_selector(".near"); assert g.locator("#cardBody h2 b").count() == 0
    counts = [int(x.replace(",", "")) for x in g.locator(".near b").all_text_contents()]; print("nearby", counts); assert counts[0] >= 1 and counts[2] >= 5
    g.click(".near li:nth-child(1) button"); g.wait_for_function("document.querySelector('#cardBody .main')"); href = g.get_attribute("#cardBody .main", "href"); print(href); assert href.startswith("watch.html#analyze?bbox=") and "&go=1" in href
    g.click("#cardX"); g.wait_for_timeout(2200); assert g.evaluate("[...document.querySelectorAll('#glow')].length") == 1 and g.evaluate("window.__energy.sat")
    g.click("#rankBtn"); assert g.locator(".rank li").count() >= 15 and "China" in g.text_content(".rank li:first-child"); g.click('[data-r="offshore"]'); assert "United Kingdom" in g.text_content(".rank")
    g.keyboard.press("Escape"); assert g.is_hidden("#card")
    g.click("#menuBtn"); g.click('[data-l="zh"]'); assert g.text_content("#nearBtn").strip() == "我家附近"
    assert g.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # a click on a point picks it
    g.evaluate("window.__energy.map.setView([53.9, 1.6], 9, { animate: false })"); g.wait_for_timeout(500)
    pt = g.evaluate("(() => { const s = window.__energy, d = s.data.offshore, m = s.map, G = 2 ** 24; for (let i = 0; i < d.n; i++) { const lon = d.x[i] / G * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * d.y[i] / G))) * 180 / Math.PI, q = m.latLngToContainerPoint([lat, lon]); if (q.x > 60 && q.x < 240 && q.y > 150 && q.y < 500) return [q.x, q.y]; } })()")
    g.mouse.click(*pt); g.wait_for_selector("#card:not([hidden])"); assert "離岸風機" in g.text_content("#cardBody h2")
    # old shared links still open the comparison tool
    g.goto(B + "/index.html#analyze?bbox=120.07,23.11,120.11,23.15&b=2023-11-01&a=2025-11-01"); g.wait_for_url("**/watch.html#analyze?bbox=*"); assert g.is_visible("#runBtn")
    assert not errors, errors
    b.close(); print("ENERGY PASS")
