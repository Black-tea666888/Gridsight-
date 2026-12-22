import os, json
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []
U = 'https://black-tea666888.github.io/Gridsight-/index.html'
with sync_playwright() as p:
    b = p.chromium.launch()
    for i in range(6):
        g = b.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW').new_page()
        bad = []; g.on('requestfailed', lambda r: bad.append(r.url[:110])); g.on('response', lambda r: r.status >= 400 and bad.append(f'{r.status} {r.url[:110]}'))
        g.goto(U + '#analyze')
        if i < 3: g.fill('#place', '台積電 台南'); g.wait_for_timeout(2000); g.click('#searchForm button'); g.wait_for_timeout(2500)
        else: g.fill('#place', '23.1100, 120.2700'); g.click('#searchForm button'); g.wait_for_timeout(1500)
        g.click('[data-q="5"]'); g.click('#runBtn'); g.wait_for_function('window.__gridsight.state.result', timeout=90000)
        L.append(json.dumps(g.evaluate("(()=>{const r=window.__gridsight.state.result;return {bbox:window.__gridsight.state.bbox.map(v=>+v.toFixed(4)),b:r.before.id,a:r.after.id,c:r.confirmDate,p:r.provider,k:r.stats.byClassHa}})()")) + ' bad=' + json.dumps(bad[:4])); g.context.close()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
