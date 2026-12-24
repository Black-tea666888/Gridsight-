import os,json,gzip,urllib.request,urllib.parse
os.makedirs('shots',exist_ok=True)
q='[out:json][timeout:170];area["ISO3166-1"="TW"][admin_level=2]->.t;(nwr["landuse"="industrial"]["name"](area.t);nwr["man_made"="works"]["name"](area.t);nwr["building"~"^(industrial|factory|manufacture|office|commercial|yes)$"]["name"~"科技|電子|光電|半導體|積體|晶圓|台積|聯電|鴻海|電腦|精密|電池|能源|材料|面板|封測|微電|電機|廠$|Fab|TSMC",i](area.t);nwr["office"="company"]["name"~"科技|電子|光電|半導體|積體|晶圓|台積|聯電|鴻海|電腦|電池|微電|電機",i](area.t););out center tags;'
try:
    r=urllib.request.Request('https://overpass-api.de/api/interpreter',data=urllib.parse.urlencode({'data':q}).encode(),headers={'User-Agent':'GridSight/1.0 (github.com/Black-tea666888/Gridsight-)'})
    j=json.load(urllib.request.urlopen(r,timeout=200)); e=j['elements']; log=f"{len(e)} {j.get('remark')} {j['osm3s'].get('timestamp_osm_base')}"
except Exception as x: e=[]; log='ERR '+str(x)[:200]
K=('name','name:en','operator','product','industrial','landuse','man_made','building','office','disused','abandoned','brand')
gzip.open('shots/taiwan.json.gz','wt').write(json.dumps([[x['type'][0]+str(x['id']),round(x.get('lat',x.get('center',{}).get('lat',99)),5),round(x.get('lon',x.get('center',{}).get('lon',0)),5),{a:b for a,b in x.get('tags',{}).items() if a in K}] for x in e],ensure_ascii=False,separators=(',',':')))
open('shots/log.txt','w').write(log)
