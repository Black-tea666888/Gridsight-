import os
from playwright.sync_api import sync_playwright
os.makedirs('shots',exist_ok=True); L=[]
with sync_playwright() as p:
    b=p.chromium.launch(args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"]); c=b.new_context(viewport={"width":390,"height":844},locale="zh-TW",has_touch=True,is_mobile=True,service_workers="block"); g=c.new_page(); g.set_default_timeout(20000); g.on("pageerror",lambda e:L.append("ERR "+str(e)[:300]))
    g.add_init_script("if(!localStorage.getItem('gridsight.energy'))localStorage.setItem('gridsight.energy',JSON.stringify({seen:1}))")
    g.goto("https://black-tea666888.github.io/Gridsight-/"); g.evaluate("__energy.more.then(()=>1)"); L.append(str(g.evaluate("[Math.round(performance.now()),!!__energy.globe?.on]"))); g.wait_for_timeout(3500); g.screenshot(path="shots/a.jpg",type="jpeg",quality=80)
    g.click("#q"); g.fill("#q","台中"); g.wait_for_timeout(1500); g.fill("#q","台中火力"); g.wait_for_selector("#sug button"); g.locator("#sug button").first.click(); g.wait_for_timeout(700); g.screenshot(path="shots/b.jpg",type="jpeg",quality=80); g.wait_for_timeout(9000); g.screenshot(path="shots/c.jpg",type="jpeg",quality=80); L.append(str(g.evaluate("[__energy.globe.on,__energy.map.getZoom()]")))
    g.click("#cardX"); g.wait_for_timeout(500); g.click("#dimBtn"); g.wait_for_timeout(2500); g.screenshot(path="shots/d.jpg",type="jpeg",quality=80)
open('shots/log.txt','w').write('\n'.join(L))
