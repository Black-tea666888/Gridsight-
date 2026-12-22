import os, json, time, subprocess
from playwright.sync_api import sync_playwright
os.makedirs('shots', exist_ok=True); L = []
for i, h in enumerate(['7b13f28', '9b5fb24']):
    subprocess.run(f'git fetch -q --depth=1 origin $(git ls-remote origin | grep -o "^{h}[0-9a-f]*" | head -1) ; true', shell=True)
subprocess.run('git fetch -q --unshallow origin main:refs/remotes/origin/main; git worktree add -q /tmp/v0 7b13f28; git worktree add -q /tmp/v1 9b5fb24', shell=True)
JS = """(()=>{const r=window.__gridsight.state.result, sum=(b)=>Object.fromEntries(['blue','green','red','nir','swir','scl','raw0'].map(k=>{if(!b[k])return [k,null];let s=0;for(const v of b[k])s+=v;return [k,+(s/b[k].length).toFixed(5)]}));
return {b:r.before.id,a:r.after.id,c:r.confirmDate,bc:r.before.clearPct,ac:r.after.clearPct,valid:r.stats.validPct,w:r.width,h:r.height,B:sum(r.beforeBands),A:sum(r.afterBands),k:r.stats.byClassHa}})()"""
with sync_playwright() as p:
    b = p.chromium.launch()
    for i in range(2):
        s = subprocess.Popen(['python3', '-m', 'http.server', str(8800 + i)], cwd=f'/tmp/v{i}', stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
        for z in range(2):
            g = b.new_context(viewport={'width': 390, 'height': 844}, locale='zh-TW', service_workers='block').new_page(); reqs = []
            g.on('requestfailed', lambda r: reqs.append('F ' + r.url[-60:])); g.on('response', lambda r: 'sentinel-cogs' in r.url and reqs.append(f'{r.status} {r.url[-46:]}'))
            g.goto(f'http://127.0.0.1:{8800+i}/index.html#analyze'); g.fill('#place', '23.1104, 120.27525'); g.click('#searchForm button'); g.wait_for_timeout(1500); g.click('[data-q="5"]'); g.click('#runBtn')
            g.wait_for_function('window.__gridsight.state.result', timeout=90000); L.append(f'v{i} ' + json.dumps(g.evaluate(JS))); 
            if z == 0: L.append('   ' + ' | '.join(sorted(set(reqs)))[:2500])
            g.context.close()
        s.kill()
    b.close()
open('shots/log.txt', 'w').write('\n'.join(L))
