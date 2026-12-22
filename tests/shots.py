import os, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/index.html'
with sync_playwright() as p:
    b = p.chromium.launch()
    for i, q in enumerate(['台積電 台南', '台中車站', '桃園機場']):
        g = b.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW', has_touch=True, is_mobile=True).new_page(); g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e)))
        g.goto(U + '#analyze'); g.fill('#place', q); g.click('#searchForm button')
        try: g.wait_for_selector('#found:not([hidden])', timeout=12000); L.append(q + ' => ' + g.inner_text('#found').replace('\n', ' | '))
        except Exception: L.append(q + ' => none; toast: ' + (g.text_content('#toastMsg') or ''))
        g.wait_for_timeout(2500); g.screenshot(path=f'shots/f{i}.jpg', type='jpeg', quality=75)
        t = time.time(); g.click('[data-q="5"]'); g.click('#runBtn'); g.wait_for_function('window.__gridsight.state.result', timeout=90000); L.append(f'  {time.time()-t:.1f}s ' + g.inner_text('#rSummary')); g.wait_for_timeout(6500)
        g.screenshot(path=f'shots/r{i}.jpg', type='jpeg', quality=75); g.context.close()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
