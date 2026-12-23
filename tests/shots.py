import os, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/'
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader","--enable-webgl","--ignore-gpu-blocklist"])
    def pg(w,h,m):
        g = b.new_context(viewport={'width': w, 'height': h}, locale='zh-TW', has_touch=m, is_mobile=m).new_page(); g.set_default_timeout(30000); g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e))); g.on('response', lambda r: r.status>=400 and L.append(f'{r.status} {r.url[:110]}')); return g
    def s(g,n,w=3500): g.wait_for_timeout(w); g.screenshot(path=f'shots/{n}.jpg', type='jpeg', quality=80)
    try:
        g = pg(390,844,True); t=time.time(); g.goto(U); g.evaluate("window.__energy.ready.then(()=>1)"); L.append(f'ready {time.time()-t:.1f}s'); s(g,'a',2600)
        g.evaluate("window.__energy.setTime(29)"); g.fill('#q','彰化縣芳苑鄉'); g.press('#q','Enter'); g.wait_for_selector('.near'); L.append(g.inner_text('.near').replace('\n',' ')); s(g,'b')
        g.click('.near li:nth-child(1) button'); s(g,'c',5000); L.append(g.get_attribute('#cardBody .main','href'))
        g.goto(U+'#51.5380,-0.0560,18'); g.reload(); g.evaluate("window.__energy.ready.then(()=>1)"); s(g,'d',6000)
        g.goto(U+'#24.0300,120.2300,10'); g.reload(); g.evaluate("window.__energy.ready.then(()=>1)"); s(g,'e',5000); g.goto(U+'#23.6,120.9,7.5'); g.reload(); g.evaluate('window.__energy.ready.then(()=>1)'); s(g,'h',5000)
        d = pg(1280,800,False); d.goto(U+'#53.0,3.0,5.5'); d.evaluate("window.__energy.ready.then(()=>1)"); s(d,'f',5000)
    except Exception as e: L.append('FAIL ' + str(e)[:400])
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
