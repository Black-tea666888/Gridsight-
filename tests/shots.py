import os, json, time, subprocess, base64
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []
subprocess.run('git fetch -q --unshallow origin main:refs/remotes/origin/main; git fetch -q origin up54; git worktree add -q /tmp/v0 ec725a6; git worktree add -q /tmp/v1 873c2b2b5e43217acc2290685e87162b0962084f', shell=True)
P = {'taichung':'24.137,120.687','tainan_fab':'23.1104,120.27525','ximen':'25.042,121.507','shibuya':'35.659,139.70','taoyuan_air':'25.0797,121.2342','qigu':'23.13,120.09','topaz':'35.38,-120.06','tsmc_az':'33.775,-112.155','kaohsiung':'22.6115,120.2803'}
JS = """(()=>{const r=window.__gridsight.state.result,w=r.width,c=r.classes,seen=new Uint8Array(c.length),sz=[];
for(let s=0;s<c.length;s++){if(c[s]!==1||seen[s])continue;const q=[s];seen[s]=1;for(let k=0;k<q.length;k++){const i=q[k],x=i%w;for(const dy of[-w,0,w])for(const dx of[-1,0,1]){const j=i+dy+dx;if(x+dx<0||x+dx>=w||j<0||j>=c.length||seen[j]||c[j]!==1)continue;seen[j]=1;q.push(j)}}sz.push(q.length)}
const b=[0,0,0,0,0];for(const s of sz)b[s<6?0:s<12?1:s<25?2:s<100?3:4]+=s;
return {built:+r.stats.infraHa.toFixed(1),maybe:+(r.stats.byClassHa.maybe||0).toFixed(1),patchHa_lt6_12_25_100_more:b.map(v=>+(v/100).toFixed(1)),b:r.before.date,a:r.after.date,c:r.confirmDate,e:r.earlierDate,clr:[r.before.clearPct|0,r.after.clearPct|0],oth:+r.stats.byClassHa.other.toFixed(1),valid:r.stats.validPct|0}})()"""
with sync_playwright() as p:
    b = p.chromium.launch()
    for i in range(2):
        s = subprocess.Popen(['python3','-m','http.server',str(8800+i)], cwd=f'/tmp/v{i}', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
        for n, q in P.items():
            g = b.new_context(viewport={'width':390,'height':844}, locale='zh-TW', service_workers='block').new_page()
            try:
                g.goto(f'http://127.0.0.1:{8800+i}/index.html#analyze'); g.fill('#place', q.replace(',', ', ')); g.click('#searchForm button'); g.wait_for_timeout(1200); g.click('[data-q="5"]'); t0=time.time(); g.click('#runBtn'); g.wait_for_function('window.__gridsight.state.result', timeout=60000)
                L.append(f'v{i} {n} {time.time()-t0:.1f}s ' + json.dumps(g.evaluate(JS)))
                if i: g.wait_for_timeout(800); g.evaluate("document.querySelector('[data-stage=change]')?.click()"); g.wait_for_timeout(600); g.locator('#stage, .stage').first.screenshot(path=f'shots/{n}.jpg', type='jpeg', quality=80)
            except Exception as e: L.append(f'v{i} {n} FAIL ' + str(e)[:200])
            g.context.close()
        s.kill()
    b.close()
open('shots/log.txt','w').write('\n'.join(L))
