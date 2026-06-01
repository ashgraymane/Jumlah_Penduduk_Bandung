import json
from pathlib import Path

def norm(s):
    return (s or '').lower().replace(' ','')

def avg_coords(coords):
    sx=sy=n=0
    for c in coords:
        if not isinstance(c,(list,tuple)) or len(c)<2: continue
        sx+=float(c[0]); sy+=float(c[1]); n+=1
    return [sx/n, sy/n] if n else None

def point_in_ring(pt, ring):
    x,y=pt
    inside=False
    j=len(ring)-1
    for i in range(len(ring)):
        xi,yi=ring[i][0],ring[i][1]
        xj,yj=ring[j][0],ring[j][1]
        if ((yi>y)!=(yj>y)) and (x < (xj-xi)*(y-yi)/(yj-yi+0.0)+xi):
            inside=not inside
        j=i
    return inside

def point_in_poly(pt, geom):
    if geom['type']=='Polygon':
        return point_in_ring(pt, geom['coordinates'][0])
    if geom['type']=='MultiPolygon':
        for poly in geom['coordinates']:
            if point_in_ring(pt, poly[0]):
                return True
    return False

BASE=Path(__file__).parent
pend=json.loads((BASE/'bandung-penduduk.json').read_text(encoding='utf-8'))
kec=json.loads((BASE/'bandung-kecamatan.json').read_text(encoding='utf-8'))

# compute representative points for penduduk
points=[]
for f in pend['features']:
    geom=f.get('geometry')
    if not geom: continue
    rep=None
    if geom['type']=='MultiPolygon':
        rep=avg_coords(geom['coordinates'][0][0])
    elif geom['type']=='Polygon':
        rep=avg_coords(geom['coordinates'][0])
    if rep:
        jp = f.get('properties',{}).get('jumlah_pdd') or f.get('properties',{}).get('jumlah') or 0
        try: jp=float(jp)
        except: jp=0
        points.append((rep[0],rep[1],jp))

# aggregate into kecamatan
aggs=[0]*len(kec['features'])
for x,y,jp in points:
    for i,f in enumerate(kec['features']):
        if point_in_poly((x,y), f['geometry']):
            aggs[i]+=jp
            break

values=[v for v in aggs if v>0]
values.sort()
print('aggregated nonzero count:', len(values))
if not values:
    print('no values found')
    raise SystemExit

def quantile(vals,q):
    n=len(vals)
    idx=int(q*(n-1))
    return vals[idx]

classes=4
quantiles=[quantile(values,i/classes) for i in range(1,classes)]
print('quantiles:',quantiles)
from collections import Counter
print('value counts:', Counter(values))
print('all aggs:')
for i,f in enumerate(kec['features']):
    print(i, f['properties'].get('nama_wilayah') or f['properties'].get('nama') , '->', aggs[i])
