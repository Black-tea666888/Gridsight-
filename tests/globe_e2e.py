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
    # the opening flight ends at the size the screen allows, and a finger may cut it short
    g.wait_for_function("Math.abs(__energy.globe.r - __energy.globe.room().r) < 2", timeout=30000); E("(G.arrive(), 1)"); assert E("G.r < G.room().r * .5"); g.wait_for_function("!__energy.globe.move && !__energy.globe.own && Math.abs(__energy.globe.r - __energy.globe.room().r) < 2", timeout=30000)
    # dragging turns it the way the finger goes
    E("(G.spinning = false, G.vx = 0)"); lon = E("G.lon"); g.mouse.move(120, 320); g.mouse.down(); g.mouse.move(200, 320, steps=6); g.wait_for_timeout(200); g.mouse.up(); assert E("G.lon") < lon - 5, (lon, E("G.lon")); assert g.is_hidden("#card"), "a drag is not a tap"
    # folding gives the globe more room
    y = E("G.cy"); g.click("#fold"); g.wait_for_timeout(1500); assert not g.is_visible("#tabs") and g.is_visible("#nearBtn") and E("G.cy") > y + 30; g.click("#fold"); g.wait_for_timeout(500); assert g.is_visible("#tabs"); g.click("#tabKind")
    # one kind alone raises its own towers, and time lowers them
    g.click('[data-k="offshore"]'); assert "數量" in g.text_content("#tall"); many = E("G.stand.length"); assert 50 < many < 1400; g.evaluate("__energy.setTime(0)"); assert E("G.stand.length") < many; g.evaluate("__energy.setTime(29)"); g.click("#every")
    # a country lights up and stays on the globe
    E("(G.turn(-25, 134, 2.6, 50), 1)"); g.wait_for_timeout(900); g.mouse.click(E("G.cx - 12"), E("G.cy")); g.wait_for_selector(".nat"); assert "澳洲" in g.text_content("#cardBody h2"), g.text_content("#cardBody h2"); assert E("G.on && G.lit && G.codes[G.chosen] === 'AU'")
    g.wait_for_timeout(1800); assert E("G.cy + 60") < g.evaluate("document.querySelector('#card').getBoundingClientRect().top"), "the country stays clear of the card"; g.click("#cardX"); assert not E("G.lit")
    # after a card is put away every key of the panel is there again, and the notice in the middle never catches a finger
    assert g.evaluate("getComputedStyle(document.querySelector('#toast')).pointerEvents") == "none"
    for k in range(4):
        g.wait_for_timeout(900); g.click("#tabGo"); g.click("#tabKind"); g.click('[data-k="offshore"]', timeout=5000); g.click("#every"); E("(G.turn(-25, 134, 2.6, 50), 1)"); g.wait_for_timeout(900); g.mouse.click(E("G.cx - 12"), E("G.cy")); g.wait_for_selector(".nat"); g.click("#cardX")
    # a tower dives to its plant on the flat map
    E("(G.turn(29, 111, 3.2, 50), 1)"); g.wait_for_timeout(900); at = E("(() => { const o = G.stand.find((o) => o.k === 'plant' && S.data.plant.info[o.i][2] === 22500), t = 1 + o.h, la = G.lat * Math.PI / 180, lo = G.lon * Math.PI / 180, z1 = o.v[0] * Math.sin(lo) + o.v[2] * Math.cos(lo), x = o.v[0] * Math.cos(lo) - o.v[2] * Math.sin(lo), y = o.v[1] * Math.cos(la) - z1 * Math.sin(la), z = o.v[1] * Math.sin(la) + z1 * Math.cos(la), k = 3 / (4 - z * t); return [G.cx + x * t * k * G.r, G.cy - y * t * k * G.r]; })()")
    g.mouse.click(*at); g.wait_for_selector("#card:not([hidden])"); assert "22,500" in g.text_content("#cardBody"), g.text_content("#cardBody")[:120]; g.wait_for_function("!__energy.globe.on", timeout=9000); g.wait_for_timeout(2300); assert not g.evaluate("document.body.classList.contains('zooming')"); assert E("map.getZoom()") > 12 and g.is_visible("#satBtn"); g.click("#cardX"); g.wait_for_timeout(300)
    # one pinch goes from the globe to the ground without lifting the fingers
    if E("G.on") is False: g.click("#dimBtn"); g.wait_for_function("__energy.globe.on"); g.wait_for_timeout(1300)
    t = c.new_cdp_session(g); X, Y = E("G.cx"), E("G.cy"); F = lambda d: [{"x": X - d, "y": Y, "id": 0}, {"x": X + d, "y": Y, "id": 1}]
    zooms = []
    for _ in range(2):
        t.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": F(14)})
        for i in range(1, 25): t.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": F(14 + i * 7)}); zooms.append((E("G.on"), E("map.getZoom()"))) if i % 6 == 0 else None
        t.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}); g.wait_for_timeout(700)
        if not E("G.on"): break
    assert not E("G.on") and max(z for on, z in zooms if not on) > 5, zooms; assert E("map.getZoom()") % 0.5 == 0 and g.is_hidden("#card"); g.wait_for_timeout(300); g.mouse.click(5, 420)
    if g.is_visible("#card"): g.click("#cardX"); g.wait_for_timeout(300)
    # moving out far enough brings the globe back; the wheel goes down again; the switch is remembered
    g.evaluate("__energy.map.setView([30, 111], 4, { animate: false })"); g.wait_for_function("__energy.globe.on"); g.wait_for_timeout(1300); assert abs(E("G.lon") - 111) < 6; g.mouse.move(195, 300)
    for _ in range(30):
        if not E("G.on"): break
        g.mouse.wheel(0, -120); g.wait_for_timeout(40)
    assert not E("G.on") and E("map.getZoom()") == 4.5; g.wait_for_timeout(600); g.click("#dimBtn"); g.wait_for_function("__energy.globe.on"); g.wait_for_timeout(500); g.click("#dimBtn"); assert not E("G.on"); g.reload(); g.evaluate("__energy.more.then(() => 1)"); assert not E("G.on") and "立體地球" in g.text_content("#dimBtn")
    g.click("#dimBtn"); g.focus("#globe"); lon = E("G.lon"); g.keyboard.press("ArrowRight"); g.wait_for_timeout(700); assert E("G.lon") > lon + 5
    # the tour flies by itself, goes on when told, and the back button leaves it on the globe
    g.click("#tabGo"); g.click("#tourBtn"); g.wait_for_function("document.querySelector('#tour').classList.contains('rest')", timeout=30000); assert "22,500" in g.text_content("#tourP") and g.text_content("#tourN") == "1 / 6" and E("S.sat && !G.on") and not g.is_visible("#dock")
    g.mouse.click(195, 250); g.wait_for_timeout(200); assert not g.evaluate("document.querySelector('#tour').classList.contains('rest')") and g.is_hidden("#card"), "touching the map only stops the clock"
    for _ in range(4): g.click("#tourR"); g.wait_for_timeout(150)
    assert g.text_content("#tourT") == "新竹"; g.wait_for_function("__energy.map.getZoom() === 11.5 && !__energy.globe.on", timeout=30000); g.go_back(); g.wait_for_function("__energy.globe.on"); assert g.is_hidden("#tour") and g.is_visible("#dock") and not E("S.sat") and "index.html" in g.url
    # on its side nothing covers the globe
    g.set_viewport_size({"width": 844, "height": 390}); g.wait_for_timeout(1500); assert E("G.cx - G.r * .7746") > g.evaluate("(() => { const b = document.querySelector('#dock').getBoundingClientRect(); return b.right; })()") - 12; assert g.evaluate("['tourBtn', 'dimBtn', 'nearBtn', 'rankBtn'].every((id) => { const b = document.getElementById(id).getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('button')?.id === id; })")
    assert g.evaluate("document.documentElement.scrollWidth <= innerWidth"); assert not errors, errors; print("GLOBE PASS"); b.close()
