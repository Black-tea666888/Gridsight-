import os, json, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []
U = os.environ.get('U', 'https://black-tea666888.github.io/Gridsight-/index.html')
def log(*a): L.append(' '.join(map(str, a))); print(L[-1], flush=True)
with sync_playwright() as p:
    b = p.chromium.launch()
    def page(w, h, m):
        g = b.new_context(viewport={'width': w, 'height': h}, locale='zh-TW', has_touch=m, is_mobile=m, device_scale_factor=1).new_page()
        g.on('pageerror', lambda e: log('PAGEERROR', e)); g.on('console', lambda c: c.type == 'error' and log('console', c.text[:200])); g.on('requestfailed', lambda r: log('failed', r.url[:140], r.failure)); return g
    def s(g, n, full=False): g.wait_for_timeout(2500); g.screenshot(path=f'shots/{n}.jpg', type='jpeg', quality=70, full_page=full)
    def step(name, f):
        t = time.time()
        try: f(); log('ok', name, f'{time.time()-t:.1f}s')
        except Exception as e: log('FAIL', name, str(e)[:300])
    m = page(390, 844, True)
    def a():
        t = time.time(); m.goto(U + '#analyze'); log('load', f'{time.time()-t:.1f}s'); s(m, 'm1_ask')
    def c():
        m.fill('#place', '台積電 台南'); m.wait_for_timeout(2500); s(m, 'm2_suggest'); m.click('#searchForm button'); m.wait_for_timeout(2500)
        m.click('[data-q="5"]'); m.click('#runBtn'); m.wait_for_timeout(2500); m.screenshot(path='shots/m3_scan.jpg', type='jpeg', quality=70)
        m.wait_for_function('window.__gridsight.state.result', timeout=90000); s(m, 'm4_result'); m.click('#sheetGrab'); s(m, 'm5_full')
        m.evaluate("document.getElementById('panel').scrollTop=420"); s(m, 'm6_full2')
    def d():
        m.goto(U + '#sites'); m.reload(); m.click('#starterFleet'); m.locator('.site [data-act=check]').first.click(); m.wait_for_function("document.querySelector('.site img.thumb')", timeout=90000); s(m, 'm7_places', True)
        m.locator('.site h3 a').first.click(); s(m, 'm8_place'); m.click('#bdRun'); m.wait_for_selector('#bdBody', state='visible', timeout=150000); s(m, 'm9_timeline', True)
    k = page(1280, 800, False)
    def e():
        k.goto(U + '#analyze'); k.select_option('#preset', index=2); k.wait_for_timeout(1500); s(k, 'd1_ask'); k.click('#runBtn'); k.wait_for_function('window.__gridsight.state.result', timeout=90000); s(k, 'd2_result')
    for n, f in (('open', a), ('check', c), ('places', d), ('desktop', e)): step(n, f)
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
