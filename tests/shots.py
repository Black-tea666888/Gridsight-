H='789e16349dd317d130cbc288e9c161bd145c3dac'
import os, json, time, subprocess
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []
subprocess.run(f'git fetch -q --unshallow origin main:refs/remotes/origin/main; git fetch -q origin up63; git worktree add -q /tmp/v0 f140cd7; git worktree add -q /tmp/v1 {H}', shell=True)
P = [('taichung',24.137,120.687,3,'2021-12-12'),('ximen',25.042,121.507,3,'2021-12-12'),('shibuya',35.659,139.70,3,'2021-12-12'),('taoyuan',25.0797,121.2342,3,'2021-12-12'),('tainan_fab',23.1104,120.27525,3,'2021-12-12'),('qigu',23.13,120.09,3,'2021-12-12'),('topaz',35.38,-120.07,10,'2021-12-12'),('iowa',42.03,-93.6,5,'2021-12-01'),('tsmc_az',33.775,-112.158,3,'2020-11-13'),('benban',24.435,32.71,10,'2017-11-15'),('bhadla',27.5,71.95,10,'2017-02-15')]
with sync_playwright() as p:
    b = p.chromium.launch()
    for i in range(2):
        s = subprocess.Popen(['python3','-m','http.server',str(8800+i)], cwd=f'/tmp/v{i}', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
        for n,la,lo,side,d in P:
            g = b.new_context(viewport={'width':390,'height':844}, service_workers='block').new_page()
            try:
                import math
                h=side/2/111.32; w=h/math.cos(math.radians(la)); bb=f'{lo-w:.5f},{la-h:.5f},{lo+w:.5f},{la+h:.5f}'
                g.goto(f'http://127.0.0.1:{8800+i}/index.html#analyze?bbox={bb}&b={d}&a=2026-12-12&go=1'); g.wait_for_function('window.__gridsight.state.result', timeout=60000)
                L.append(f'v{i} {n:10s} '+g.evaluate("(()=>{const r=window.__gridsight.state.result,k=r.stats.byClassHa;return `built ${k.built.toFixed(1)} maybe ${k.maybe.toFixed(1)} other ${k.other.toFixed(1)} ${r.before.date} ${r.after.date} c ${r.confirmDate}`})()"))
            except Exception as e: L.append(f'v{i} {n} FAIL ' + str(e)[:150])
            g.context.close()
        s.kill()
    b.close()
open('shots/log.txt','w').write('\n'.join(L))
