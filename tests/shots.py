import os
from playwright.sync_api import sync_playwright
os.makedirs('shots',exist_ok=True); L=[]
with sync_playwright() as p:
    b=p.chromium.launch(args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"]); c=b.new_context(viewport={"width":390,"height":844},device_scale_factor=2,locale="zh-TW",has_touch=True,is_mobile=True,service_workers="block"); g=c.new_page(); g.set_default_timeout(60000); g.on("pageerror",lambda e:L.append("ERR "+str(e)[:300]))
    g.add_init_script("if(!localStorage.getItem('gridsight.energy'))localStorage.setItem('gridsight.energy',JSON.stringify({seen:1,hinted:1}))")
    g.goto("https://black-tea666888.github.io/Gridsight-/"); g.evaluate("__energy.more.then(()=>1)"); g.click("#tourBtn")
    for n in range(6):
        g.wait_for_function(f"document.querySelector('#tourN').textContent.startsWith('{n+1} ')&&document.querySelector('#tour').classList.contains('rest')"); g.wait_for_timeout(3500); g.screenshot(path=f"shots/{n}.jpg",type="jpeg",quality=82); L.append(g.text_content("#tourT"))
        if n<5: g.click("#tourR")
open('shots/log.txt','w').write('\n'.join(L))
