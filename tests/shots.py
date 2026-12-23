import os, json, time, subprocess, urllib.request, urllib.parse
os.makedirs('shots', exist_ok=True); L = []
def sh(c): return subprocess.run(c, shell=True, capture_output=True, text=True).stdout.strip()[-1500:]
for f in ('solar','wind'):
    L.append(sh(f'curl -sSL -o {f}.gpkg -w "%{{http_code}} %{{size_download}}" https://github.com/microsoft/global-renewables-watch/releases/download/v1.0/{f}_all_2024q2_v1.gpkg'))
import sqlite3
for f in ('solar','wind'):
    try:
        c = sqlite3.connect(f'{f}.gpkg'); t = c.execute("select table_name,srs_id from gpkg_contents").fetchall(); L.append(str(t)); n=t[0][0]
        L.append(str(c.execute(f'pragma table_info("{n}")').fetchall())); L.append(str([tuple(str(v)[:60] for v in r) for r in c.execute(f'select * from "{n}" limit 2')])); L.append(str(c.execute(f'select count(*) from "{n}"').fetchone()))
    except Exception as e: L.append(str(e))
r = json.load(urllib.request.urlopen('https://zenodo.org/api/records/18735421')); L.append(str(r['metadata'].get('license'))); L.append(str([(x['key'],x['size'],x['links']['self']) for x in r['files']]))
L.append(sh('pip install -q pandas pyarrow geopandas 2>&1 | tail -1'))
u=[x['links']['self'] for x in r['files'] if x['key']=='DeepOWT.parquet']
if u:
    sh(f'curl -sSL -o owt.parquet "{u[0]}"'); import pandas as pd; d=pd.read_parquet('owt.parquet'); L.append(str(d.shape)+str(list(d.columns))[:1500]); L.append(str(d.iloc[0].to_dict())[:1500])
for q in ('nwr["generator:source"="solar"]["location"="roof"]','nwr["generator:source"="solar"]','nwr["generator:source"="solar"]["generator:place"="roof"]','node["generator:source"="solar"]["location"="roof"]'):
    try:
        t=time.time(); x=urllib.request.urlopen(urllib.request.Request('https://overpass-api.de/api/interpreter',data=urllib.parse.urlencode({'data':f'[out:json][timeout:240];{q};out count;'}).encode(),headers={'User-Agent':'GridSight data build (github.com/Black-tea666888/Gridsight-)'}),timeout=280).read(); L.append(q+' '+str(json.loads(x)['elements'][0]['tags'])+f' {time.time()-t:.0f}s')
    except Exception as e: L.append(q+' '+str(e))
open('shots/log.txt','w').write('\n'.join(L))
