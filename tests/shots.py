H='6fbe75ab21f6ddf4c80706fca319b53ca6ac6034'
import os, json, time, subprocess
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []
subprocess.run(f'git fetch -q --unshallow origin main:refs/remotes/origin/main; git fetch -q origin up55; git worktree add -q /tmp/v0 7b87105; git worktree add -q /tmp/v1 {H}', shell=True)
S0 = [('benban',[32.68,24.40,32.80,24.50],'2017-12-01'),('topaz',[-120.10,35.34,-120.02,35.42],'2018-06-01'),('tsmc_az',[-112.18,33.75,-112.13,33.80],'2020-06-01'),('qigu',[120.07,23.11,120.11,23.15],'2018-01-01'),('taoyuan',[121.21,25.06,121.26,25.10],'2018-01-01')]
S=S0[2:3]
with sync_playwright() as p:
    b = p.chromium.launch()
    for i in (1,):
        s = subprocess.Popen(['python3','-m','http.server',str(8800+i)], cwd=f'/tmp/v{i}', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
        for n, bb, base in S:
            g = b.new_context(viewport={'width':390,'height':844}, locale='zh-TW', service_workers='block').new_page(); R=[]; g.on('requestfinished', lambda r: R.append((r.url[:60], r.timing['startTime'], r.timing['responseEnd']))); g.on('pageerror', lambda e: L.append('PAGEERROR '+str(e)))
            try:
                U=f'http://127.0.0.1:{8800+i}/index.html'
                g.goto(U); g.evaluate("([n,b,d])=>localStorage.setItem('gridsight.v1',JSON.stringify({sites:[{id:n,name:n,type:'solar',bbox:b,baselineDate:d,history:[],threshold:5}],settings:{}}))",[n,bb,base]); g.goto(U+'#sites'); g.reload(); g.locator('.site h3 a').first.click(); g.wait_for_timeout(500)
                t0=time.time(); g.click('#bdRun'); g.wait_for_function("document.querySelector('#bdBody').offsetHeight||!document.querySelector('#bdError').hidden",timeout=170000)
                T=[x for x in R if x[1]>t0*1000]; api=[x for x in T if 'search' in x[0]]; img=[x for x in T if 'cogs' in x[0]]
                L.append(f'api {len(api)} avg {sum(x[2] for x in api)/max(1,len(api)):.0f}ms max {max(x[2] for x in api):.0f} | img {len(img)} avg {sum(x[2] for x in img)/max(1,len(img)):.0f}ms')
                L.append('timeline(s) api: '+' '.join(f'{(x[1]/1000-t0):.1f}+{x[2]/1000:.1f}' for x in api)+' img span '+f'{min(x[1] for x in img)/1000-t0:.1f}-{max(x[1]+x[2] for x in img)/1000-t0:.1f}')
                L.append(f'v{i} {n} {time.time()-t0:.0f}s ' + g.evaluate("(()=>{const s=JSON.parse(localStorage['gridsight.v1']).sites[0].build;return s?JSON.stringify({d:s.dates.length,first:s.baseline,all:s.dates.map(x=>x.slice(2,7)).join(' '),ha:s.ha||s.curve||s.cum}):document.querySelector('#bdError').textContent})()")[:520] + ' | ' + g.inner_text('#bdBody')[:110].replace('\n',' '))
            except Exception as e: L.append(f'v{i} {n} FAIL ' + str(e)[:200])
            g.context.close()
        s.kill()
    b.close()
open('shots/log.txt','w').write('\n'.join(L))
