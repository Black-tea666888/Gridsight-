import os, json, urllib.request, ssl
os.makedirs('shots', exist_ok=True); L = []
ctx=ssl.create_default_context(); ctx.verify_flags&=~ssl.VERIFY_X509_STRICT
def get(u): return urllib.request.urlopen(urllib.request.Request(urllib.parse.quote(u,safe=':/?&=%#+,;'),headers={'User-Agent':'Mozilla/5.0 GridSight'}),timeout=60,context=ctx).read()
import urllib.parse
for i in (144658,52424,16423,17141,32848,16427,77722):
    try:
        r=json.loads(get(f'https://data.gov.tw/api/v2/rest/dataset/{i}'))['result']; L.append(f"== {i} {r.get('title')} {r.get('license')}")
        for k,x in enumerate(r['distribution']):
            u=x['resourceDownloadUrl']; L.append(f"- {k} {x.get('resourceDescription')} {x.get('resourceFormat')} {u}")
            if k>14: continue
            try:
                b=get(u); open(f'shots/{i}_{k}','wb').write(b)
                for e in ('utf-8-sig','big5hkscs'):
                    try: t=b.decode(e); break
                    except UnicodeDecodeError: t='(binary)'
                L.append(f'   {len(b)}B '+t[:420].replace('\r','').replace('\n',' / '))
            except Exception as e: L.append('   ERR '+str(e)[:150])
    except Exception as e: L.append(f'{i} ERR {str(e)[:200]}')
open('shots/log.txt','w').write('\n'.join(L))
