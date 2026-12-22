import os, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/index.html'
with sync_playwright() as p:
    b = p.chromium.launch()
    for i, q in enumerate(['台中車站', '高雄港', 'Shibuya']):
        g = b.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW', has_touch=True, is_mobile=True).new_page(); g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e)))
        g.goto(U + '#analyze'); g.click('#place'); g.fill('#place', q); g.wait_for_timeout(3000); g.screenshot(path=f'shots/s{i}.jpg', type='jpeg', quality=75); L.append('suggest: ' + g.inner_text('#suggest').replace(chr(10), ' / ')); g.click('#searchForm button')
        try: g.wait_for_selector('#found:not([hidden])', timeout=12000); L.append(q + ' => ' + g.inner_text('#found').replace('\n', ' | '))
        except Exception: L.append(q + ' => none; toast: ' + (g.text_content('#toastMsg') or ''))
        g.wait_for_timeout(2500); g.screenshot(path=f'shots/f{i}.jpg', type='jpeg', quality=75)
        t = time.time()
        try: g.click('[data-q="5"]', timeout=8000); g.click('#runBtn', timeout=8000); g.wait_for_function('window.__gridsight.state.result', timeout=60000); L.append(f'  {time.time()-t:.1f}s ' + g.text_content('#rSummary'))
        except Exception as e: L.append('  FAIL ' + str(e)[:400].replace(chr(10), ' ') + ' || err: ' + (g.text_content('#runError') or '') + ' prog: ' + (g.text_content('#progText') or ''))
        g.wait_for_timeout(6500)
        g.screenshot(path=f'shots/r{i}.jpg', type='jpeg', quality=75); g.context.close()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
