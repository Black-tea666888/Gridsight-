import os, json, urllib.request, urllib.parse
os.makedirs('shots', exist_ok=True); L = []
def get(u,d=None,h={}): return urllib.request.urlopen(urllib.request.Request(u,data=d,headers={'User-Agent':'Mozilla/5.0 GridSight',**h}),timeout=60).read()
for q in ('太陽光電','屋頂 太陽能','再生能源 設置'):
    for u,body in (('https://data.gov.tw/api/front/dataset/list',json.dumps({"bool":[{"fulltext":{"value":q}}],"filter":[],"page_num":1,"page_limit":40,"sort":"_score_desc"}).encode()),):
        try:
            r=json.loads(get(u,body,{'Content-Type':'application/json'})); p=r.get('payload',r); s=p.get('search_result',[]); L.append(f'{q} total {p.get("search_count")}')
            for x in s: L.append(f"  {x.get('nid')} | {x.get('title')} | {x.get('agency_name')} | {str(x.get('fields') or x.get('main_field_description') or x.get('content'))[:150]}")
        except Exception as e: L.append(f'{q} {u} {str(e)[:200]}')
open('shots/log.txt','w').write('\n'.join(L))
