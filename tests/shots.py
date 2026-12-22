import os, json, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []
U = 'https://black-tea666888.github.io/Gridsight-/index.html'
JS = "(()=>{const r=window.__gridsight.state.result;return {p:r.providerId,c:r.confirmDate,built:+r.stats.infraHa.toFixed(2),maybe:+(r.stats.byClassHa.maybe||0).toFixed(2),veg:+r.stats.byClassHa.vegGain.toFixed(2)}})()"
with sync_playwright() as p:
    b = p.chromium.launch()
    for i in range(6):
        g = b.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW').new_page(); n = {'f': 0}
        g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e)))
        if i == 5: # drop the first three image requests, as a weak phone signal would
            def drop(r):
                if 'sentinel-cogs' in r.request.url and n['f'] < 3: n['f'] += 1; r.abort()
                else: r.continue_()
            g.route('**/*', drop)
        g.goto(U + '#analyze'); g.fill('#place', '台積電 台南'); g.wait_for_timeout(2000); g.click('#searchForm button'); g.wait_for_timeout(2500); g.click('[data-q="5"]')
        t = time.time(); g.click('#runBtn')
        try: g.wait_for_function('window.__gridsight.state.result', timeout=90000, polling=50); L.append(f'{time.time()-t:.1f}s dropped={n["f"]} ' + json.dumps(g.evaluate(JS)))
        except Exception as e: L.append('FAIL ' + g.text_content('#runError'))
        g.context.close()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
