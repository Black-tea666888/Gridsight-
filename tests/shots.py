import os, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/'
with sync_playwright() as p:
    b = p.chromium.launch()
    for i,(w,h,m) in enumerate(((390,844,True),)*5):
        g = b.new_context(viewport={'width': w, 'height': h}, locale='zh-TW', has_touch=m, is_mobile=m).new_page(); g.set_default_timeout(30000); g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e))); B=[0]
        g.on('response', lambda r: r.status>=400 and L.append(f'{r.status} {r.url[:100]}')); g.on('requestfinished', lambda r: B.__setitem__(0,B[0]+(r.sizes()['responseBodySize'] if 'github.io' in r.url else 0)))
        try:
            t=time.time(); g.goto(U); g.wait_for_selector('.story'); L.append(f'ready {time.time()-t:.1f}s'); g.wait_for_timeout(5000); L.append(f'own bytes {B[0]/1e6:.1f}MB'); g.screenshot(path=f'shots/a{i}.jpg', type='jpeg', quality=80)
            g.evaluate("i=>document.querySelectorAll('.story')[i].scrollIntoView({inline:'start'})",i); g.wait_for_timeout(600); g.click(f'.story:nth-child({i+1})'); g.wait_for_function('window.__gridsight.state.result', timeout=60000); L.append(g.text_content('#rSummary')); g.wait_for_timeout(2500); g.screenshot(path=f'shots/b{i}.jpg', type='jpeg', quality=80)
        except Exception as e: L.append('FAIL ' + str(e)[:300])
        g.context.close()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
