import os
from playwright.sync_api import sync_playwright
os.makedirs('shots',exist_ok=True); L=[]
with sync_playwright() as p:
    b=p.chromium.launch(args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"]); c=b.new_context(viewport={"width":390,"height":844},locale="zh-TW",has_touch=True,is_mobile=True,service_workers="block"); g=c.new_page(); g.on("pageerror",lambda e:L.append("ERR "+str(e)[:200]))
    g.goto("https://black-tea666888.github.io/Gridsight-/"); g.evaluate("localStorage.setItem('gridsight.energy','{\"seen\":1}')"); g.reload(); g.evaluate("window.__energy.more.then(()=>1)"); L.append("all data "+str(g.evaluate("Math.round(performance.now())"))+" ms, total "+g.text_content("#num")); g.wait_for_timeout(2500); g.screenshot(path="shots/a.jpg",type="jpeg",quality=70)
    def find(q,i=0): g.click("#q"); g.fill("#q",q); g.wait_for_selector("#sug button"); g.locator("#sug button").nth(i).click(); g.wait_for_timeout(2500)
    find("台積"); g.locator(".where").filter(has_text="台中").click(); g.wait_for_timeout(2500); g.locator("[data-spot]").first.click(); g.wait_for_timeout(6000); g.screenshot(path="shots/b.jpg",type="jpeg",quality=75)
    g.click("#cardX"); g.wait_for_timeout(400); find("大潭"); g.wait_for_timeout(4000); g.screenshot(path="shots/c.jpg",type="jpeg",quality=75)
    find("群創A廠"); g.wait_for_timeout(4000); g.screenshot(path="shots/d.jpg",type="jpeg",quality=75)
open('shots/log.txt','w').write('\n'.join(L))
