import os, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/index.html'
with sync_playwright() as p:
    b = p.chromium.launch()
    for i,q in enumerate(['桃園機場','台中車站','台積電 台南',None]):
        g = b.new_context(viewport={'width': 390, 'height': 1900}, locale='zh-TW', has_touch=True, is_mobile=True).new_page(); g.set_default_timeout(20000); g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e)))
        try:
            g.goto(U + '#analyze'); g.wait_for_timeout(1500)
            if q: g.fill('#place', q); g.click('#searchForm button'); g.wait_for_timeout(2500); g.evaluate("document.querySelector('[data-q=\"5\"]').click();document.getElementById('runBtn').click()")
            else: g.evaluate("document.querySelector('#examples button').click()")
            t=time.time(); g.wait_for_function('window.__gridsight.state.result', timeout=60000); L.append(f'{q} {time.time()-t:.1f}s ' + g.text_content('#rSummary')); g.wait_for_timeout(1500)
            g.evaluate("document.body.classList.add('x');const s=document.querySelector('#sheetGrab');s&&s.click()"); g.wait_for_timeout(900); g.evaluate("document.querySelector('#rHero').scrollIntoView({block:'start'})"); g.wait_for_timeout(9000)
            g.screenshot(path=f'shots/a{i}.jpg', type='jpeg', quality=80)
        except Exception as e: L.append(f'{q} FAIL ' + str(e)[:200])
        g.context.close()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
