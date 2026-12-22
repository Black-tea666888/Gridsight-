import os, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/index.html'
with sync_playwright() as p:
    b = p.chromium.launch()
    for i,q in [(1,'JASM')]:
        g = b.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW', has_touch=True, is_mobile=True, accept_downloads=True).new_page(); g.set_default_timeout(30000); g.on('pageerror', lambda e: L.append('PAGEERROR ' + str(e)))
        try:
            g.goto(U + '#analyze'); g.wait_for_timeout(1000)
            if i: g.click('#examples button:nth-child(2)')
            else: g.fill('#place', q); g.click('#searchForm button'); g.wait_for_timeout(2500); g.click('[data-q="5"]'); g.click('#runBtn')
            g.wait_for_selector('#storyBtn:not([hidden])', timeout=60000); L.append(g.text_content('#rSummary')); g.click('#storyBtn'); t = time.time()
            g.wait_for_function("document.getElementById('bdBody').offsetHeight>0||!document.getElementById('bdError').hidden", timeout=150000); L.append(f'story {time.time()-t:.0f}s ' + g.inner_text('#bdText') + g.inner_text('#bdError')); g.wait_for_timeout(1500); L.append('why '+str(g.is_visible('#bdWhy'))+' '+g.inner_text('#bdDate')); g.set_viewport_size({'width':390,'height':1500}); g.wait_for_timeout(800); g.screenshot(path=f'shots/p{i}.jpg', type='jpeg', quality=80)
            g.click('#bdVideo'); g.wait_for_selector('#bdClip:not([hidden])', timeout=90000)
            with g.expect_download() as d: g.click('#bdClipSave')
            d.value.save_as(f'shots/clip{i}.mp4')
        except Exception as e: L.append('FAIL ' + str(e)[:400])
        g.context.close()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
