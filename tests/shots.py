import os,json,gzip,time,urllib.request,urllib.parse
os.makedirs('shots',exist_ok=True); L=[]
U='https://overpass-api.de/api/interpreter'
def ask(q):
    for n in range(2):
        try:
            r=urllib.request.Request(U,data=urllib.parse.urlencode({'data':q}).encode(),headers={'User-Agent':'GridSight/1.0 (github.com/Black-tea666888/Gridsight-)'})
            j=json.load(urllib.request.urlopen(r,timeout=200))
            if j.get('remark'): L.append('  remark '+j['remark'][:150])
            if j['elements']: return j['elements'],j.get('osm3s',{}).get('timestamp_osm_base')
        except Exception as e: L.append('  '+str(e)[:120])
        time.sleep(20)
    return [],None
KEEP=('name','name:en','name:zh','name:zh-Hant','operator','operator:en','plant:source','plant:output:electricity','start_date','product','industrial','landuse','man_made','building','telecom','disused','abandoned','brand')
Q={
'plants':'[out:json][timeout:180][maxsize:1000000000];nwr["power"="plant"]["plant:source"]["plant:source"!~"^(solar|wind)$"];out center tags;',
'dc':'[out:json][timeout:120];(nwr["telecom"="data_center"];nwr["building"="data_center"];);out center tags;',
'works':'[out:json][timeout:120];(nwr["man_made"="works"]["product"~"semicond|chip|wafer|integrated.?circuit|electronic|batter|display|lcd|computer|phone|solar",i];nwr["industrial"~"semicond|electronic|microchip|batter|wafer_fab",i];);out center tags;',
'named':'[out:json][timeout:170];(way["landuse"="industrial"][~"^(name|name:en|operator)$"~"TSMC|台積電|聯華電子|力積電|世界先進|旺宏|華邦電|南亞科|GlobalFoundries|Samsung Electronics|삼성전자|SK hynix|SK하이닉스|Micron |Intel |Infineon|STMicro|NXP|Kioxia|キオクシア|Renesas|ルネサス|中芯国际|长江存储|日月光|矽品|Amkor|Foxconn|鴻海|富士康|友達光電|群創|京东方|BOE|宁德时代|CATL|LG Display|삼성디스플레이|Gigafactory|Texas Instruments"];);out center tags;',
}
for k,q in Q.items():
    t=time.time(); e,at=ask(q); L.append(f'{k} {len(e)} {round(time.time()-t)}s {at}')
    o=[[x['type'][0]+str(x['id']),round(x.get('lat',x.get('center',{}).get('lat',99)),5),round(x.get('lon',x.get('center',{}).get('lon',0)),5),{a:b for a,b in x.get('tags',{}).items() if a in KEEP}] for x in e]
    gzip.open(f'shots/{k}.json.gz','wt').write(json.dumps(o,ensure_ascii=False,separators=(',',':'))); time.sleep(8)
open('shots/log.txt','w').write('\n'.join(L))
