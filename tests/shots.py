import os, time
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []; U = 'https://black-tea666888.github.io/Gridsight-/index.html'
S = [('tsmc_az',[-112.178,33.757,-112.138,33.791],'2020-05-20'),('jasm',[130.829,32.8715,130.861,32.8985],'2021-08-01'),('taoyuan',[121.2123,25.060,121.2555,25.0995],'2019-06-01'),('benban',[32.655,24.385,32.765,24.485],'2017-06-01'),('qigu',[120.065,23.110,120.115,23.155],'2018-12-01')]
with sync_playwright() as p:
    b = p.chromium.launch()
    for n,bb,d in S:
        g = b.new_context(viewport={'width': 390, 'height': 844}, locale='en-US', accept_downloads=True).new_page(); g.set_default_timeout(30000)
        try:
            g.goto(U); g.evaluate("([n,b,d])=>localStorage.setItem('gridsight.v1',JSON.stringify({sites:[{id:n,name:n,type:'other',bbox:b,baselineDate:d,history:[],threshold:5}],settings:{}}))",[n,bb,d]); g.goto(U+'#sites'); g.reload(); g.locator('.site h3 a').first.click(); g.wait_for_timeout(500); g.click('#bdRun')
            g.wait_for_function("document.getElementById('bdBody').offsetHeight>0||!document.getElementById('bdError').hidden", timeout=150000); L.append(n+' '+g.evaluate("(()=>{const x=JSON.parse(localStorage['gridsight.v1']).sites[0].build;return JSON.stringify([x.baseline,x.dates,x.ha])})()")); g.wait_for_timeout(1500)
            g.click('#bdVideo'); g.wait_for_selector('#bdClip:not([hidden])', timeout=90000)
            with g.expect_download() as k: g.click('#bdClipSave')
            k.value.save_as(f'shots/{n}.mp4')
        except Exception as e: L.append('FAIL ' + n + str(e)[:300])
        g.context.close()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
