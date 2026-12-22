import os, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/index.html'
with sync_playwright() as p:
    b = p.chromium.launch(); g = b.new_context(viewport={'width': 390, 'height': 2600}, locale='zh-TW', has_touch=True, is_mobile=True, device_scale_factor=1.5).new_page(); g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e)))
    g.goto(U + '#analyze'); g.fill('#place', '桃園機場'); g.click('#searchForm button'); g.wait_for_timeout(2500); g.click('[data-q="5"]'); g.click('#runBtn'); g.wait_for_function('window.__gridsight.state.result', timeout=90000); g.wait_for_timeout(7000)
    g.click('#sheetGrab'); g.wait_for_timeout(800); g.evaluate("document.querySelectorAll('#panel details.fold').forEach(d=>{if(d.id!='advFold'&&d.id!='proFold')d.open=true})"); g.evaluate("document.getElementById('panel').scrollTop=600"); g.wait_for_timeout(800)
    g.screenshot(path='shots/a.jpg', type='jpeg', quality=80); L.append(g.inner_text('#panel')[:3000])
    g.context.close(); b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
