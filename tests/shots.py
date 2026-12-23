import os, json, time, subprocess, urllib.request, urllib.parse, gzip
os.makedirs('shots', exist_ok=True); L = []
def get(u,d=None,t=300): return urllib.request.urlopen(urllib.request.Request(u,data=d,headers={'User-Agent':'GridSight data build (github.com/Black-tea666888/Gridsight-)'}),timeout=t).read()
open('shots/owt.parquet','wb').write(get('https://zenodo.org/api/records/18735421/files/DeepOWT_locations_quarterly_labels.parquet/content'))
B=[(-60,-180,24,180),(24,-180,38,-30),(38,-180,72,-30),(24,-30,46,5),(24,5,46,180),(46,-30,52.2,0),(52.2,-30,54,0),(54,-30,72,0),(46,0,49.5,8),(46,8,49.5,30),(49.5,0,51.5,8),(49.5,8,51.5,30),(51.5,0,53,8),(51.5,8,53,30),(53,0,72,10),(53,10,72,30),(46,30,72,180)]
rows=0; out=gzip.open('shots/roof.csv.gz','wt',compresslevel=9)
def ask(b,depth=0):
    global rows
    s=','.join(map(str,b)); q=f'[out:csv(::lat,::lon;false;",")][timeout:260][maxsize:1000000000][bbox:{s}];(nwr["generator:source"="solar"]["location"="roof"];nwr["generator:source"="solar"]["generator:place"="roof"];);out center;'
    for k in range(3):
        try:
            t=time.time(); x=get('https://overpass-api.de/api/interpreter',urllib.parse.urlencode({'data':q}).encode()).decode()
            if '<html' in x[:200] or 'runtime error' in x[-600:]: raise Exception('runtime '+x[-200:])
            n=0
            for l in x.split('\n'):
                p=l.split(',')
                if len(p)==2 and p[0] and p[1]: out.write(f'{float(p[0]):.5f},{float(p[1]):.5f}\n'); n+=1
            rows+=n; L.append(f'{s} {n} {time.time()-t:.0f}s'); time.sleep(4); return
        except Exception as e:
            L.append(f'{s} try {k} {str(e)[:120]}'); time.sleep(25)
    if depth<2:
        a,b0,c,d=b; m=(b0+d)/2; ask((a,b0,c,m),depth+1); ask((a,m,c,d),depth+1)
t0=time.time()
for b in B:
    if time.time()-t0>620: L.append('OUT OF TIME '+str(b)); continue
    ask(b)
out.close(); L.append(f'rows {rows}')
open('shots/log.txt','w').write('\n'.join(L))
