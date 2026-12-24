import json,subprocess,numpy as np,cv2,pycountry
T=json.loads(subprocess.check_output(['node','-e',"const t=require('/tmp/wa/node_modules/topojson-client'),w=require('/tmp/wa/node_modules/world-atlas/countries-50m.json');console.log(JSON.stringify({c:t.feature(w,w.objects.countries),b:t.mesh(w,w.objects.countries,(a,b)=>a!==b),o:t.mesh(w,w.objects.countries,(a,b)=>a===b)}))"],))
W,H,K=2048,1024,4
def px(r,s=K): a=np.array(r,float); return np.stack([(a[:,0]+180)/360*W*s,(90-a[:,1])/180*H*s],1)
def unroll(r): # follows a ring across the date line, closes it over the pole when it goes all the way round, and gives it on every side
    a=np.array(r,float); lon=a[:,0].copy()
    for i in range(1,len(lon)):
        while lon[i]-lon[i-1]>180: lon[i:]-=360
        while lon[i]-lon[i-1]<-180: lon[i:]+=360
    p=np.stack([lon,a[:,1]],1)
    if abs(lon[-1]-lon[0])>180: y=-90 if a[:,1].mean()<0 else 90; p=np.vstack([p,[lon[-1],y],[lon[0],y]])
    return [p+[s,0] for s in(-360,0,360)]
land=np.zeros((H*K,W*K),np.uint8); ids=np.zeros((H,W),np.uint8); codes=['']
for f in T['c']['features']:
    n=str(f.get('id') or '').zfill(3); c=pycountry.countries.get(numeric=n); code=c.alpha_2 if c else {'Kosovo':'XK'}.get(f['properties']['name'],'')
    if code=='AQ': pass
    codes.append(code); i=len(codes)-1; assert i<256
    P=f['geometry']['coordinates'] if f['geometry']['type']=='MultiPolygon' else [f['geometry']['coordinates']]
    for poly in P:
        for k in range(3): cv2.fillPoly(land,[np.round(px(unroll(r)[k])).astype(np.int32) for r in poly],255)
        m=np.zeros((H,W),np.uint8); [cv2.fillPoly(m,[np.round(px(unroll(r)[k],1)).astype(np.int32) for r in poly],1) for k in range(3)]; ids[m>0]=i
def lines(m,w):
    o=np.zeros((H*K,W*K),np.uint8)
    for r in m['coordinates']:
        p=px(r); 
        if len(p)<2: continue
        for a,b in zip(p[:-1],p[1:]):
            if abs(a[0]-b[0])>W*K/2 or (min(a[0],b[0])<2 and max(a[0],b[0])<2) or (min(a[0],b[0])>W*K-2): continue
            cv2.line(o,tuple(np.round(a).astype(int)),tuple(np.round(b).astype(int)),255,w,cv2.LINE_AA)
    return cv2.resize(o,(W,H),interpolation=cv2.INTER_AREA)
R=cv2.resize(land,(W,H),interpolation=cv2.INTER_AREA); C=lines(T['o'],6); B=lines(T['b'],4)
out='/home/claude/gridsight-/data/'
cv2.imwrite(out+'world.png',cv2.merge([B,C,R])[:, :, ::1],[cv2.IMWRITE_PNG_COMPRESSION,9]) # BGR: b=borders g=coast r=land
cv2.imwrite(out+'lands.png',ids,[cv2.IMWRITE_PNG_COMPRESSION,9]); json.dump(codes,open(out+'lands.json','w'))
print(len(codes),[f['properties']['name'] for f,c in zip(T['c']['features'],codes[1:]) if not c],codes[ids[int((90-23.7)/180*H),int((121+180)/360*W)]])
