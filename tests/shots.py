import os
from playwright.sync_api import sync_playwright
os.makedirs('shots',exist_ok=True); L=[]
with sync_playwright() as p:
    b=p.chromium.launch(args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"]); g=b.new_context(viewport={"width":600,"height":600},service_workers="block").new_page()
    for i,(la,lo,ha,q) in enumerate([[24.11056, 120.42355, 362, 0], [24.09999, 120.39003, 152, 0], [23.73142, 120.15968, 108, 16], [23.14738, 120.09593, 102, 0], [23.72193, 120.15972, 81, 17], [23.14273, 120.12498, 76, 14], [23.54721, 120.17088, 72, 7], [23.1636, 120.10389, 68, 9]]):
        try:
            g.goto("about:blank"); g.goto(f"https://black-tea666888.github.io/Gridsight-/#{la},{lo},14"); g.evaluate("window.__energy.ready.then(()=>1)"); g.add_style_tag(content="header,.dock,.side,#toast,.toast{display:none!important}"); g.wait_for_timeout(6000); g.screenshot(path=f"shots/t{i}.jpg",type="jpeg",quality=70); L.append(f"{i} ok")
        except Exception as e: L.append(f"{i} ERR {str(e)[:200]}")
open('shots/log.txt','w').write('\n'.join(L))
