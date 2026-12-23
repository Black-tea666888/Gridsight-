"""Builds data/ from the open datasets. Kept for reproducibility: paths are the ones used on the build machine.
Inputs: solar_all_2024q2_v1.gpkg and wind_all_2024q2_v1.gpkg (Global Renewables Watch v1.0), DeepOWT_locations_quarterly_labels.parquet
(Zenodo 18735421), and lat,lon lists of OpenStreetMap objects with generator:source=solar and location=roof (Overpass)."""
# ---- step 1: read
import sqlite3, struct, math, json, numpy as np, pandas as pd, shapely, gzip
from shapely import wkb
R=20037508.342789244
def geo(b):
    f=b[3]; e=(f>>1)&7; return b[8+[0,32,48,48,64][e]:]
c=sqlite3.connect('/tmp/grw/solar.gpkg')
S=[]; polys=[]
for g,co,y,q,a,l in c.execute('select geom,COUNTRY,construction_year,construction_quarter,area,landcover_in_2018 from solar_all_2024q2'):
    p=shapely.from_wkb(geo(g)); ce=p.centroid
    if ce.is_empty or p.area<=0: continue
    y0=ce.y; k=math.cos(2*math.atan(math.exp(y0/6378137))-math.pi/2)
    real=p.area*k*k
    S.append((ce.x/(2*R)+.5,.5-ce.y/(2*R),(y-2017)*4+q-4,real,co,a)); polys.append(p)
S=pd.DataFrame(S,columns='x y q area co a0'.split()); print(S.describe()); print((S.area/S.a0.where(S.a0>0)).describe())
c=sqlite3.connect('/tmp/grw/wind.gpkg')
W=[]
for g,co,y,q in c.execute('select geom,COUNTRY,construction_year,construction_quarter from wind_all_2024q2'):
    x,yy=struct.unpack('<dd',geo(g)[5:21]); W.append((x/(2*R)+.5,.5-yy/(2*R),int((y-2017)*4+q-4),co))
W=pd.DataFrame(W,columns='x y q co'.split()); print(W.describe())
d=pd.read_parquet('/tmp/en/owt.parquet'); Q=[k for k in d.columns if k[0]=='Y']; O=[]
for r in d.itertuples(index=False):
    v=r[1:-1]
    if v[-1]!='offshore wind turbine': continue
    i=next(i for i in range(len(v)) if all(t=='offshore wind turbine' for t in v[i:])); lo,la=struct.unpack('<dd',r[-1][5:21])
    s=math.sin(math.radians(la)); O.append((lo/360+.5,.5-math.log((1+s)/(1-s))/(4*math.pi),max(0,i-7),lo,la))
O=pd.DataFrame(O,columns='x y q lon lat'.split()); print(O.q.value_counts().sort_index().to_dict(),len(O))
S.to_pickle('/tmp/en/S.pkl');W.to_pickle('/tmp/en/W.pkl');O.to_pickle('/tmp/en/O.pkl')
import pickle; pickle.dump(shapely.to_wkb(np.array(polys,dtype=object)),open('/tmp/en/P.pkl','wb'))
# duplicates between onshore and offshore sets
from scipy.spatial import cKDTree
t=cKDTree(W[['x','y']].values); dd,ii=t.query(O[['x','y']].values); m=dd*2*R*np.cos(np.radians(O.lat)); print('offshore within 150 m of onshore set',(m<150).sum())
# ---- step 2: farms, turbines, outlines
import numpy as np, pandas as pd, json, gzip, os, pickle, math, shapely, struct, shutil
from scipy.spatial import cKDTree
R=20037508.342789244; D='/home/claude/gridsight-/data'; shutil.rmtree(D,ignore_errors=True); os.makedirs(D+'/panels')
S,W,O=[pd.read_pickle(f'/tmp/en/{k}.pkl') for k in 'SWO']; P=np.array(pickle.load(open('/tmp/en/P.pkl','rb')),dtype=object)
lat=lambda y: np.degrees(2*np.arctan(np.exp((.5-y)*2*np.pi))-np.pi/2)
O['la']=lat(O.y)
t=cKDTree(O[['x','y']].values); dd,_=t.query(W[['x','y']].values); W=W[dd*2*R*np.cos(np.radians(lat(W.y)))>=150].copy()
fix={'Republic of Korea':'South Korea','Türkiye':'Turkey'}
for d in (S,W): d['co']=d.co.fillna('').replace(fix)
# offshore: nearest country with land installations, corrected for the German Bight and Dogger Bank
land=pd.concat([S[['x','y','co']],W[['x','y','co']]]); land=land[land.co!='']; k=np.cos(np.radians(lat(land.y)))
lt=cKDTree(np.c_[land.x,land.y]); _,i=lt.query(O[['x','y']].values); O['co']=land.co.values[i]
lo=(O.x-.5)*360; la=O.la
O.loc[(la>53.8)&(la<55.35)&(lo>6.1)&(lo<8.6),'co']='Germany'; O.loc[(la>54.3)&(lo>0.5)&(lo<3.2),'co']='United Kingdom'
print(O.co.value_counts().head(24).to_dict())
names=sorted(set(S.co)|set(W.co)|set(O.co)); ix={n:i for i,n in enumerate(names)}; print(len(names))
def morton(x,y):
    r=np.zeros(len(x),dtype=np.uint64)
    for b in range(24): r|=((x>>b)&1).astype(np.uint64)<<np.uint64(2*b); r|=((y>>b)&1).astype(np.uint64)<<np.uint64(2*b+1)
    return r
def write(name,d,size=None):
    x=(d.x.values*2**24).astype(np.uint32); y=(d.y.values*2**24).astype(np.uint32); o=np.argsort(morton(x,y)); x,y=x[o],y[o]
    cols=[]
    for v in (x,y):
        z=np.diff(v.astype(np.int64),prepend=0); z=((z<<1)^(z>>63)).astype(np.uint32) # zigzag delta
        cols+=[(z>>(8*b)&255).astype(np.uint8) for b in (0,1,2,3)]
    cols+=[d.q.values[o].astype(np.uint8), d.co.map(ix).values[o].astype(np.uint8)]
    if size is not None: cols.append(size[o].astype(np.uint8))
    raw=b''.join(c.tobytes() for c in cols); z=gzip.compress(raw,9,mtime=0); open(f'{D}/{name}.bin','wb').write(z); print(name,len(d),len(raw),len(z)); return o
sz=np.clip(np.round(np.log2(S.area.values/1e4)*12)+1,1,255) # hectares = 2^((v-1)/12)
os_=write('solar',S,sz); write('onshore',W); write('offshore',O)
# yearly totals per country, hectares or turbines, cumulative at each quarter 0..29
st={}
for key,d,val in (('s',S,S.area.values/1e4),('w',W,np.ones(len(W))),('o',O,np.ones(len(O)))):
    for co,g in pd.DataFrame({'co':d.co.values,'q':d.q.values,'v':val}).groupby('co'):
        c=np.bincount(g.q,weights=g.v,minlength=30).cumsum(); st.setdefault(co,{})[key]=[int(round(v)) for v in c[[0,4,8,12,16,20,24,26,29]]]; st[co]['n'+key]=len(g)
json.dump({'countries':names,'steps':[0,4,8,12,16,20,24,26,29],'stats':{k:v for k,v in st.items() if k}},open(f'{D}/meta.json','w'),separators=(',',':'),ensure_ascii=False)
# panel outlines, one file per z7 tile
P=shapely.from_wkb(P); P=shapely.simplify(P,9,preserve_topology=False); tiles={}
for j,(p,x,y) in enumerate(zip(P,S.x.values,S.y.values)):
    if p.is_empty: continue
    tx,ty=int(x*128),int(y*128)
    for q in (p.geoms if p.geom_type=='MultiPolygon' else [p]):
        c=np.asarray(q.exterior.coords)[:-1]; u=np.round(((c[:,0]/(2*R)+.5)*128-tx)*32768).astype(np.int64)+16384; v=np.round(((.5-c[:,1]/(2*R))*128-ty)*32768).astype(np.int64)+16384
        a=np.c_[np.clip(u,0,65535),np.clip(v,0,65535)]; keep=np.r_[True,np.any(np.diff(a,axis=0)!=0,axis=1)]; a=a[keep]
        if len(a)>2: tiles.setdefault((tx,ty),[]).append((int(S.q.values[j]),a))
tot=0; big=0
for (tx,ty),L in tiles.items():
    n=np.array([len(a) for _,a in L],dtype='<u2'); q=np.array([k for k,_ in L],dtype=np.uint8); xy=np.concatenate([a for _,a in L]).astype('<u2')
    z=gzip.compress(struct.pack('<I',len(L))+n.tobytes()+q.tobytes()+xy[:,0].tobytes()+xy[:,1].tobytes(),9,mtime=0); open(f'{D}/panels/{tx}-{ty}.bin','wb').write(z); tot+=len(z); big=max(big,len(z))
print('panel tiles',len(tiles),tot/1e6,'MB max',big/1e3,'kB'); json.dump(sorted(f'{a}-{b}' for a,b in tiles),open(D+'/panels/index.json','w'),separators=(',',':'))
# ---- step 3: ISO country codes
import json,pycountry
p='/home/claude/gridsight-/data/meta.json'; m=json.load(open(p)); fix={'Turkey':'TR','South Korea':'KR','North Korea':'KP','Russia':'RU','Iran':'IR','Vietnam':'VN','Taiwan':'TW','Laos':'LA','Kosovo':'XK','Czech Republic':'CZ','Democratic Republic of the Congo':'CD','Palestine':'PS','Palestina':'PS','Swaziland':'SZ','Macedonia':'MK','Cape Verde':'CV','Ivory Coast':'CI',"Côte d'Ivoire":'CI','Brunei':'BN','Reunion':'RE','Northern Cyprus':'CY'}
c=[];miss=[]
for n in m['countries']:
    k=fix.get(n)
    if n and not k:
        try:k=pycountry.countries.lookup(n).alpha_2
        except LookupError:
            try:k=pycountry.countries.search_fuzzy(n)[0].alpha_2
            except LookupError: miss.append(n)
    c.append(k or n)
print('missing',miss); print([ (n,k) for n,k in zip(m['countries'],c) if n and k and not (len(k)==2 and pycountry.countries.get(alpha_2=k) and pycountry.countries.get(alpha_2=k).name[:4]==n[:4])][:40])
json.dump({'countries':c},open(p,'w'),separators=(',',':'),ensure_ascii=False)
# ---- step 4: roofs
import numpy as np, gzip, os, json, shutil, glob
D='/home/claude/gridsight-/data'; shutil.rmtree(D+'/roof',ignore_errors=True); os.makedirs(D+'/roof')
a=np.concatenate([np.loadtxt(f,delimiter=',') for f in sorted(glob.glob('/tmp/en/roof*.csv.gz'))]); a=np.unique(a,axis=0); a=a[np.abs(a[:,0])<85]; print('roofs',len(a))
la,lo=a[:,0],a[:,1]; s=np.sin(np.radians(la)); x=lo/360+.5; y=.5-np.log((1+s)/(1-s))/(4*np.pi)
tw=((lo>119.3)&(lo<122.1)&(la>21.8)&(la<25.4)).sum(); print('taiwan box',tw)
Z=256; tx=(x*Z).astype(int); ty=(y*Z).astype(int); key=tx*1000+ty; o=np.lexsort((y,x,key)); tot=0; big=0; names=[]
for k in np.unique(key):
    m=o[np.searchsorted(key[o],k):np.searchsorted(key[o],k,side='right')]
    X=((x[m]*Z-k//1000)*65536).astype('<u2'); Y=((y[m]*Z-k%1000)*65536).astype('<u2'); j=np.lexsort((X&1023,Y>>10,X>>10)); X,Y=X[j],Y[j]; v=np.r_[X,Y]
    z=gzip.compress((v&255).astype(np.uint8).tobytes()+(v>>8).astype(np.uint8).tobytes(),9,mtime=0); n=f'{k//1000}-{k%1000}'; names.append(n); open(f'{D}/roof/{n}.bin','wb').write(z); tot+=len(z); big=max(big,len(z))
print('tiles',len(names),tot/1e6,'MB max',big/1e3)
g=(x*4096).astype(int)*4096+(y*4096).astype(int); u,c=np.unique(g,return_counts=True); gx,gy=u//4096,u%4096; sz=np.clip(np.round(np.log2(c)*14)+1,1,160)
raw=b''.join(v.astype(np.uint8).tobytes() for v in (gx&255,gx>>8,gy&255,gy>>8,sz)); z=gzip.compress(raw,9,mtime=0); open(D+'/roof.bin','wb').write(z); print('grid',len(u),len(z))
m=json.load(open(D+'/meta.json')); m={'countries':m['countries'],'roofs':int(len(a)),'roofTiles':names,'panelTiles':sorted(f[:-4] for f in os.listdir(D+'/panels') if f.endswith('.bin'))}; json.dump(m,open(D+'/meta.json','w'),separators=(',',':'),ensure_ascii=False)
