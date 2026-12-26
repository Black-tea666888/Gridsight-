"""Drives the energy map with outside hosts blocked: drawing, time, layers, picking, nearby, ranking, links."""
import os, re
from playwright.sync_api import sync_playwright
B = os.environ.get("GRIDSIGHT_BASE", "http://127.0.0.1:8765")
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"]); errors = []
    c = b.new_context(viewport={"width": 390, "height": 844}, locale="en-GB", has_touch=True, is_mobile=True, service_workers="block"); g = c.new_page(); g.on("pageerror", lambda e: errors.append(str(e) + " " + (e.stack or "")[:900]))
    g.route(re.compile(r"https://.*"), lambda r: r.abort())
    g.route("https://nominatim.openstreetmap.org/**", lambda r: r.fulfill(status=200, content_type="application/json", body='[{"lat":"24.03","lon":"120.45","display_name":"<b>Fangyuan</b>, Changhua","boundingbox":["24.0","24.1","120.4","120.5"]}]'))
    g.goto(B + "/index.html"); g.evaluate("localStorage.setItem('gridsight.energy','{\"seen\":1,\"flat\":true}')"); g.reload(); g.evaluate("window.__energy.more.then(() => 1)")
    n = lambda: int(re.sub(r"\D", "", g.text_content("#num")))
    now = n(); assert now > 1_700_000, now
    g.evaluate("window.__energy.setTime(0)"); old = n(); assert old < now and g.text_content("#when") == "By 2017", (old, g.text_content("#when"))
    g.click("#tabTime"); g.click("#play"); g.wait_for_timeout(1500); assert n() > old; g.click("#play"); g.evaluate("window.__energy.setTime(29)")
    g.click("#tabKind"); assert n() == now, "leaving the years brings the present back"; g.click('[data-k="offshore"]'); assert "1/8" in g.text_content("#tabKind"); assert n() == 15100 and g.text_content("#numL") == "Wind at sea"
    g.click('[data-k="offshore"]'); assert n() == now, "pressing the last one again shows everything"
    g.fill("#q", "Fangyuan"); g.press("#q", "Enter"); g.wait_for_selector(".near"); assert g.locator("#cardBody h2 b").count() == 0
    counts = [int(x.replace(",", "")) for x in g.locator(".near b").all_text_contents()]; print("nearby", counts); assert counts[0] >= 1 and counts[2] >= 5
    g.click(".near li:nth-child(1) button"); g.wait_for_function("document.querySelector('#cardBody .main')"); href = g.get_attribute("#cardBody .main", "href"); print(href); assert href.startswith("watch.html#analyze?bbox=") and "&go=1" in href
    g.click("#cardX"); g.wait_for_timeout(2200); assert g.evaluate("[...document.querySelectorAll('#glow')].length") == 1 and g.evaluate("window.__energy.sat")
    g.click("#tabGo"); g.click("#rankBtn"); assert "is number" in g.text_content("#cardBody") or "zh" not in g.evaluate("navigator.language"); assert g.locator(".rank li").count() >= 15 and "China" in g.text_content(".rank li:first-child"); g.click('[data-r="offshore"]'); assert "United Kingdom" in g.text_content(".rank")
    g.keyboard.press("Escape"); assert g.is_hidden("#card")
    g.click("#menuBtn"); g.click('[data-l="zh"]'); assert "我家附近" in g.text_content("#nearBtn")
    assert g.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # a click on a point picks it
    g.evaluate("window.__energy.map.setView([53.9, 1.6], 9, { animate: false })"); g.wait_for_timeout(500)
    pt = g.evaluate("(() => { const s = window.__energy, d = s.data.offshore, m = s.map, G = 2 ** 24; for (let i = 0; i < d.n; i++) { const lon = d.x[i] / G * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * d.y[i] / G))) * 180 / Math.PI, q = m.latLngToContainerPoint([lat, lon]); if (q.x > 60 && q.x < 240 && q.y > 150 && q.y < 500) return [q.x, q.y]; } })()")
    g.mouse.click(*pt); g.wait_for_selector("#card:not([hidden])"); assert "離岸風機" in g.text_content("#cardBody h2")
    # the back button closes the card and keeps the page; a shared link opens the same light
    g.go_back(); g.wait_for_timeout(300); assert g.is_hidden("#card") and "index.html" in g.url or g.url.split("#")[0].endswith("/index.html")
    g.mouse.click(*pt); g.wait_for_selector("#card:not([hidden])"); g.evaluate("() => { navigator.share = (o) => { window.__s = o.url; return Promise.resolve(); }; }"); g.click(".share"); link = g.evaluate("window.__s"); assert link.endswith(",p"), link
    g.click("#cardX"); g.wait_for_timeout(300); assert g.is_hidden("#card")
    k = c.new_page(); k.route(re.compile(r"https://.*"), lambda r: r.abort()); k.goto(link); k.wait_for_selector("#card:not([hidden])", timeout=10000); assert "離岸風機" in k.text_content("#cardBody h2"); k.close()
    g.click("#q"); g.fill("#q", "丹"); g.wait_for_selector("#sug button"); assert "丹麥" in g.text_content("#sug"); g.click("#sug button"); g.wait_for_timeout(2200); assert g.evaluate("window.__energy.map.getBounds().contains([56, 9.5])"); assert "丹麥" in g.text_content("#cardBody h2") and g.locator(".nat").count() == 5 and g.locator(".bars rect").count() == 25, g.text_content("#cardBody")
    g.click(".share"); link = g.evaluate("window.__s"); assert link.endswith("#country=DK"), link
    k = c.new_page(); k.route(re.compile(r"https://.*"), lambda r: r.abort()); k.goto(link); k.wait_for_selector(".nat", timeout=10000); assert "丹麥" in k.text_content("#cardBody h2"); k.close()
    g.locator(".big [data-i]").first.click(); g.wait_for_timeout(1900); assert "太陽能電廠" in g.text_content("#cardBody h2"); g.click(".link"); g.wait_for_selector("[data-plant]"); g.locator("[data-plant]").first.click(); assert "MW" in g.text_content("#cardBody") and "OpenStreetMap" in g.text_content("#cardBody"); g.wait_for_timeout(2000); assert g.evaluate("window.__energy.map.getZoom()") > 12; g.click(".link"); assert "丹麥" in g.text_content("#cardBody h2"); g.click("#cardX"); g.wait_for_timeout(300); assert g.is_hidden("#card")
    g.evaluate("window.__energy.map.setView([25.04, 121.55], 12, { animate: false })"); g.wait_for_selector(".pub.all"); g.locator(".pub.all").click(); g.wait_for_timeout(1800); assert g.locator('.pub:not(.fabm)').count() > 20; g.wait_for_timeout(500)
    at = g.evaluate("[...document.querySelectorAll('.pub:not(.fabm)')].map(e => e.getBoundingClientRect()).map(r => [r.x + r.width / 2, r.y + r.height / 2]).find(([x, y]) => document.elementFromPoint(x, y)?.closest('.pub'))"); assert at; g.mouse.click(*at); assert g.locator(".pubs li").count() >= 1 and "kW" in g.text_content(".pubs"); g.click("#cardX"); g.wait_for_timeout(300)
    # power plants and chip factories: search, company page, city card, closed nuclear plants, country page, everything button
    g.click("#q"); g.fill("#q", "台積電"); g.wait_for_selector("#sug button"); g.click("#sug button"); assert "台積電" in g.text_content("#cardBody h2") and "新竹" in g.text_content("#cardBody"), g.text_content("#cardBody")[:200]
    g.locator(".where").first.click(); g.wait_for_timeout(1900); assert g.locator(".fabs li").count() >= 5 and g.locator(".fabm").count() > 5
    g.locator("[data-spot]").first.click(); g.wait_for_timeout(1700); assert g.evaluate("window.__energy.map.getZoom()") > 15 and g.get_attribute("#satBtn", "aria-pressed") == "true"; g.click("#satBtn"); g.click('#cardX'); g.wait_for_timeout(300); assert n() == 323; g.click('[data-k="every"]') if g.is_visible('[data-k="every"]') else None; g.click("#q"); g.fill("#q", "核三"); g.wait_for_selector("#sug button"); g.click("#sug button"); g.wait_for_timeout(1900); assert "已停止發電" in g.text_content("#cardBody") and "1,780" in g.text_content("#cardBody")
    g.click("#cardBody .link"); g.wait_for_selector(".mix"); assert "晶片廠" in g.text_content("#cardBody") and g.locator(".key li").count() >= 4; g.click("#cardX"); g.wait_for_timeout(300)
    g.click("#tabKind"); g.click('[data-k="fab"]'); assert g.text_content("#num") == "323"; g.click('[data-k="every"]'); assert g.get_attribute('[data-k="every"]', "aria-pressed") == "true"
    g.click("#q"); g.fill("#q", "聯發科"); g.wait_for_selector("#sug button"); g.click("#sug button"); g.wait_for_timeout(1900); assert "晶片設計" in g.text_content("#cardBody"); g.click("#cardBody .link"); g.wait_for_selector("[data-only]"); g.click("[data-only]"); g.wait_for_timeout(400); assert n() > 1000 and g.text_content("#numL") == "其他科技廠"; g.click("#every")
    # home is remembered on this device, the circle can be made wider, and an empty search offers something
    g.click("#tabGo"); g.evaluate("window.__energy.around(24.15, 120.67)"); g.wait_for_selector("[data-km]"); few = g.text_content(".lead b"); g.click('[data-km="30"]'); g.wait_for_function("document.querySelector('[data-km=\"30\"]')?.getAttribute('aria-pressed') === 'true'"); assert int(g.text_content(".lead b").replace(",", "")) > int(few.replace(",", ""))
    g.click("[data-home]"); g.wait_for_timeout(500); g.click("#cardX"); g.wait_for_timeout(300); assert "回到" in g.text_content("#nearBtn"); g.click("#nearBtn"); g.wait_for_selector("[data-here]"); g.click("[data-home]"); g.wait_for_timeout(500); g.click("#cardX"); g.wait_for_timeout(300); assert "回到" not in g.text_content("#nearBtn")
    g.click("#askBtn"); assert g.locator("#sug button").count() >= 3; g.locator("#sug button", has_text="台積電").click(); assert "台積電" in g.text_content("#cardBody h2"); g.click("#cardX"); g.wait_for_timeout(300); g.click("#every") if g.is_visible("#every") else None
    # five questions a day: answered to the end, remembered, and never a round that cannot be made from the real data
    g.click("#tabGo"); g.click("#quizBtn"); g.wait_for_selector("[data-pick]"); first = g.locator("[data-pick]").all_text_contents(); g.click("#cardX"); g.wait_for_timeout(400); g.click("#quizBtn"); assert g.locator("[data-pick]").all_text_contents() == first
    for k in range(5):
        g.locator("[data-pick]").first.click(); g.wait_for_selector(".shown .win"); assert g.locator(".dots .yes, .dots .no").count() == k + 1; g.click("[data-go]")
        if k == 1: g.click("#cardX"); g.wait_for_timeout(400); assert "3" in g.text_content("#quizBtnS"); g.click("#quizBtn"); assert g.locator(".dots .yes, .dots .no").count() == 2
    assert g.is_visible("[data-tell]") and "明天" in g.text_content("#quizBtnS"); assert g.evaluate("JSON.parse(localStorage.getItem('gridsight.energy')).run.n") == 1
    g.click("[data-more]"); g.wait_for_selector("[data-pick]"); g.locator("[data-pick]").first.click(); assert g.evaluate("JSON.parse(localStorage.getItem('gridsight.energy')).quiz.marks.length") == 5; g.click("#cardX"); g.wait_for_timeout(400)
    bad = g.evaluate("(async () => { const q = await import('/js/energy/quiz.js'), b = __energy.boards(), out = []; for (let i = 0; i < 400; i++) { const d = q.today(new Date(2026, 11, 26 + i)); if (q.questions(q.seedOf(d), b).length !== 5) out.push(d); } return out; })()"); assert not bad, bad
    # two countries side by side: from a country, from a link, either side can be changed or swapped
    g.goto(B + "/index.html#country=TW"); g.wait_for_selector("[data-vs]"); g.click("[data-vs]"); g.wait_for_selector(".duel"); assert g.input_value("#vsA") == "TW" and g.input_value("#vsB") != "TW"
    g.select_option("#vsB", "JP"); g.wait_for_function("__energy.versus === 'TW,JP'"); assert g.locator(".duel").count() == 5 and g.locator("#vsA option[value=JP]").count() == 0; one = g.locator(".duel b").all_text_contents()
    g.click("#vsSwap"); g.wait_for_function("__energy.versus === 'JP,TW'"); two = g.locator(".duel b").all_text_contents(); assert one[0::2] == two[1::2] and one[1::2] == two[0::2]
    g.locator('.acts [data-nation="TW"]').click(); g.wait_for_selector(".bars"); assert g.evaluate("__energy.versus") == "" and "台灣" in g.text_content("#cardBody h2")
    g.evaluate("location.hash = 'vs=US,NO'"); g.wait_for_selector(".duel"); assert g.evaluate("__energy.versus") == "US,NO"; g.click("#cardX"); g.wait_for_timeout(700); assert not g.is_visible("#card") and "vs=" not in g.url
    g.goto("about:blank"); g.goto(B + "/index.html#vs=TW,TW"); g.evaluate("__energy.more.then(()=>1)"); g.wait_for_timeout(500); assert not g.is_visible(".duel")
    # old shared links still open the comparison tool
    g.goto(B + "/index.html#analyze?bbox=120.07,23.11,120.11,23.15&b=2023-11-01&a=2025-11-01"); g.wait_for_url("**/watch.html#analyze?bbox=*"); assert g.is_visible("#runBtn")
    assert not errors, errors
    b.close(); print("ENERGY PASS")
