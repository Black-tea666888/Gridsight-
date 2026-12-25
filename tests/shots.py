import os,json,gzip,time,urllib.request,urllib.parse
os.makedirs('shots',exist_ok=True); L=[]
JP='ソニーセミコンダクタ|キオクシア|ルネサス|ローム|東京エレクトロン|信越|SUMCO|村田製作所|TDK|京セラ|パナソニック|シャープ|三菱電機|東芝|富士電機|日立製作所|日立ハイテク|キヤノン|ニコン|アドバンテスト|ディスコ|SCREEN|ジャパンディスプレイ|日亜化学|太陽誘電|日本電産|ニデック|ミネベア|オムロン|キーエンス|ファナック|安川電機|富士通|セイコーエプソン|イビデン|新光電気|ラピダス|JASM|マイクロン|デンソー|浜松ホトニクス|アルプスアルパイン|日本電気硝子|レゾナック|GSユアサ|プライムアース|AESC'
KR='삼성전자|삼성디스플레이|삼성SDI|삼성전기|SK하이닉스|SK실트론|SK온|LG디스플레이|LG이노텍|LG전자|LG에너지솔루션|DB하이텍|앰코|매그나칩|에코프로|포스코퓨처엠|한미반도체|네패스'
CN='中芯|华虹|长江存储|长鑫|华为|海思|(^|[^北])京东方|华星|天马|惠科|维信诺|宁德时代|比亚迪|国轩|中创新航|亿纬|蜂巢能源|富士康|鸿海|立讯|歌尔|蓝思|欣旺达|长电科技|通富微电|华天科技|士兰微|华润微|三安|隆基|晶科|晶澳|天合|通威|中环|海康威视|大华|小米|联想|中兴|三星|英特尔|SK海力士|台积电|友达|纬创|仁宝|广达|和硕|英业达'
def ask(cc,names):
    q=f'[out:json][timeout:170];area["ISO3166-1"="{cc}"][admin_level=2]->.a;(nwr["landuse"="industrial"]["name"~"{names}"](area.a);nwr["man_made"="works"]["name"~"{names}"](area.a);nwr["building"~"^(industrial|factory|manufacture)$"]["name"~"{names}"](area.a););out center tags;'
    for n in range(2):
        try:
            r=urllib.request.Request('https://overpass-api.de/api/interpreter',data=urllib.parse.urlencode({'data':q}).encode(),headers={'User-Agent':'GridSight/1.0 (github.com/Black-tea666888/Gridsight-)'})
            j=json.load(urllib.request.urlopen(r,timeout=200)); L.append(f"{cc} {len(j['elements'])} {j.get('remark')}")
            if j['elements']: return j['elements']
        except Exception as x: L.append(cc+' '+str(x)[:120])
        time.sleep(25)
    return []
K=('name','name:en','name:zh','operator','product','industrial','landuse','man_made','building','disused','abandoned','brand'); out=[]
for cc,n in (('JP',JP),('KR',KR),('CN',CN)): out+=ask(cc,n); time.sleep(10)
gzip.open('shots/eastasia.json.gz','wt').write(json.dumps([[x['type'][0]+str(x['id']),round(x.get('lat',x.get('center',{}).get('lat',99)),5),round(x.get('lon',x.get('center',{}).get('lon',0)),5),{a:b for a,b in x.get('tags',{}).items() if a in K}] for x in out],ensure_ascii=False,separators=(',',':')))
open('shots/log.txt','w').write('\n'.join(L))
