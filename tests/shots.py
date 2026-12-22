import os, time, subprocess
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/index.html'
with sync_playwright() as p:
    b = p.chromium.launch(); g = b.new_context(viewport={'width': 390, 'height': 1500}, locale='zh-TW', has_touch=True, is_mobile=True, accept_downloads=True).new_page(); g.set_default_timeout(30000); g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e)))
    try:
        g.goto(U); g.evaluate("localStorage.setItem('gridsight.v1',JSON.stringify({sites:[{id:'a',name:'台積電亞利桑那廠',type:'construction',bbox:[-112.18,33.755,-112.135,33.795],baselineDate:'2020-06-01',history:[],threshold:5}],settings:{}}))"); g.goto(U + '#sites'); g.reload(); g.locator('.site h3 a').first.click(); g.wait_for_timeout(800)
        t = time.time(); g.click('#bdRun'); g.wait_for_selector('#bdBody', state='visible', timeout=150000); L.append(f'timeline {time.time()-t:.0f}s'); g.wait_for_timeout(1500); g.screenshot(path='shots/p.jpg', type='jpeg', quality=80, full_page=True)
        t = time.time(); g.click('#bdVideo'); g.wait_for_selector('#bdClip:not([hidden])', timeout=90000); L.append(f'video {time.time()-t:.0f}s share hidden={g.is_hidden("#bdClipShare")}')
        with g.expect_download() as d: g.click('#bdClipSave')
        d.value.save_as('shots/clip.mp4'); L.append(f'{d.value.suggested_filename} {os.path.getsize("shots/clip.mp4")}')
    except Exception as e: L.append('FAIL ' + str(e)[:400])
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
