"""Drives the 3D globe with outside hosts blocked: opening, turning, towers, countries, diving to the flat map and back."""
import os, re
from playwright.sync_api import sync_playwright
B = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"]); errors = []
    c = b.new_context(viewport={"width": 390, "height": 844}, locale="zh-TW", has_touch=True, is_mobile=True, service_workers="block")
    c.add_init_script("if (!localStorage.getItem('gridsight.energy')) localStorage.setItem('gridsight.energy', JSON.stringify({ seen: 1 }))"); g = c.new_page(); g.on("pageerror", lambda e: errors.append(str(e) + " " + (e.stack or "")[:600])); g.on("console", lambda m: errors.append(m.text) if "INVALID_" in m.text or "shader" in m.text.lower() else None)
    g.route(re.compile(r"https://.*"), lambda r: r.abort()); g.goto(B + "/index.html"); g.evaluate("__energy.more.then(() => 1)"); E = lambda s: g.evaluate("(() => { const S = __energy, G = S.globe, map = S.map; return " + s + "; })()")
    g.wait_for_function("__energy.globe.ids && __energy.globe.rise === 1"); assert E("G.on") and E("G.stand.length") > 1000 and not g.is_visible("#satBtn")
    assert E("G.landAt(23.7, 121)") == "TW" and E("G.landAt(48, 2)") == "FR" and E("G.landAt(0, -150)") == "" and E("G.landAt(65, 100)") == "RU"
    g.wait_for_function("__energy.globe.photo === 1", timeout=30000); assert E("G.lines.coast") > 1e5 and E("G.gl.getError()") == 0
    # dragging turns it the way the finger goes
    E("(G.spinning = false, G.vx = 0)"); lon = E("G.lon"); g.mouse.move(120, 320); g.mouse.down(); g.mouse.move(200, 320, steps=6); g.wait_for_timeout(200); g.mouse.up(); assert E("G.lon") < lon - 5, (lon, E("G.lon")); assert g.is_hidden("#card"), "a drag is not a tap"
    # one kind alone raises its own towers, and time lowers them
    g.click('[data-k="offshore"]'); assert "數量" in g.text_content("#tall"); many = E("G.stand.length"); assert 50 < many < 1400; g.evaluate("__energy.setTime(0)"); assert E("G.stand.length") < many; g.evaluate("__energy.setTime(29)"); g.click("#every")
    # a country lights up and stays on the globe
    E("(G.turn(-25, 134, 2.6, 50), 1)"); g.wait_for_timeout(900); g.mouse.click(E("G.cx - 12"), E("G.cy")); g.wait_for_selector(".nat"); assert "澳洲" in g.text_content("#cardBody h2"), g.text_content("#cardBody h2"); assert E("G.on && G.lit && G.codes[G.chosen] === 'AU'")
    g.wait_for_timeout(1800); assert E("G.cy + 60") < g.evaluate("document.querySelector('#card').getBoundingClientRect().top"), "the country stays clear of the card"; g.click("#cardX"); assert not E("G.lit")
    # a tower dives to its plant on the flat map
    E("(G.turn(29, 111, 3.2, 50), 1)"); g.wait_for_timeout(900); at = E("(() => { const o = G.stand.find((o) => o.k === 'plant' && S.data.plant.info[o.i][2] === 22500), t = 1 + o.h, la = G.lat * Math.PI / 180, lo = G.lon * Math.PI / 180, z1 = o.v[0] * Math.sin(lo) + o.v[2] * Math.cos(lo), x = o.v[0] * Math.cos(lo) - o.v[2] * Math.sin(lo), y = o.v[1] * Math.cos(la) - z1 * Math.sin(la), z = o.v[1] * Math.sin(la) + z1 * Math.cos(la), k = 3 / (4 - z * t); return [G.cx + x * t * k * G.r, G.cy - y * t * k * G.r]; })()")
    g.mouse.click(*at); g.wait_for_selector("#card:not([hidden])"); assert "22,500" in g.text_content("#cardBody"), g.text_content("#cardBody")[:120]; g.wait_for_function("!__energy.globe.on", timeout=9000); g.wait_for_timeout(2300); assert not g.evaluate("document.body.classList.contains('zooming')"); assert E("map.getZoom()") > 12 and g.is_visible("#satBtn"); g.click("#cardX"); g.wait_for_timeout(300)
    # moving out far enough brings the globe back; the wheel goes down again; the switch is remembered
    g.evaluate("__energy.map.setView([30, 111], 4, { animate: false })"); g.wait_for_function("__energy.globe.on"); g.wait_for_timeout(1300); assert abs(E("G.lon") - 111) < 6; g.mouse.move(195, 300)
    for _ in range(30):
        if not E("G.on"): break
        g.mouse.wheel(0, -120); g.wait_for_timeout(40)
    assert not E("G.on") and E("map.getZoom()") == 4.5; g.wait_for_timeout(600); g.click("#dimBtn"); g.wait_for_function("__energy.globe.on"); g.wait_for_timeout(500); g.click("#dimBtn"); assert not E("G.on"); g.reload(); g.evaluate("__energy.more.then(() => 1)"); assert not E("G.on") and "立體地球" in g.text_content("#dimBtn")
    g.click("#dimBtn"); g.focus("#globe"); lon = E("G.lon"); g.keyboard.press("ArrowRight"); g.wait_for_timeout(700); assert E("G.lon") > lon + 5
    assert g.evaluate("document.documentElement.scrollWidth <= innerWidth"); assert not errors, errors; print("GLOBE PASS"); b.close()
