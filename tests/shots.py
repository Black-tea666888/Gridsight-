import os
from playwright.sync_api import sync_playwright
os.makedirs('shots',exist_ok=True); L=[]
with sync_playwright() as p:
    b=p.chromium.launch(args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"]); c=b.new_context(viewport={"width":390,"height":844},device_scale_factor=3,locale="zh-TW",has_touch=True,is_mobile=True,service_workers="block"); g=c.new_page(); g.set_default_timeout(40000); g.on("pageerror",lambda e:L.append("ERR "+str(e)[:300])); bad=[]; g.on("response",lambda r:r.status>=400 and bad.append(r.url[-90:]))
    g.add_init_script("if(!localStorage.getItem('gridsight.energy'))localStorage.setItem('gridsight.energy',JSON.stringify({seen:1}))")
    g.goto("https://black-tea666888.github.io/Gridsight-/"); g.evaluate("__energy.more.then(()=>1)"); L.append("data "+str(g.evaluate("Math.round(performance.now())"))); g.wait_for_function("__energy.globe.photo===1"); L.append("photo "+str(g.evaluate("[Math.round(performance.now()),__energy.globe.dpr]"))); g.evaluate("(__energy.globe.sharp=3,__energy.globe.fit(),__energy.globe.wake())"); g.wait_for_timeout(1500); g.screenshot(path="shots/a.jpg",type="jpeg",quality=85)
    g.click("#q"); g.fill("#q","台中火力"); g.wait_for_selector("#sug button"); g.locator("#sug button").first.click(); g.wait_for_timeout(16000); g.screenshot(path="shots/b.jpg",type="jpeg",quality=85); L.append(str(g.evaluate("[__energy.globe.on,__energy.map.getZoom()]")))
    g.evaluate("__energy.map.setZoom(19,{animate:false})"); g.wait_for_timeout(7000); g.screenshot(path="shots/c.jpg",type="jpeg",quality=85)
    g.click("#satBtn"); g.evaluate("__energy.map.setView([24.2,120.6],10,{animate:false})"); g.wait_for_timeout(7000); g.screenshot(path="shots/d.jpg",type="jpeg",quality=85); L+=bad[:6]
open('shots/log.txt','w').write('\n'.join(L))
