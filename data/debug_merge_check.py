import json
from pathlib import Path

BASE = Path(__file__).parent
pend = json.loads((BASE / 'bandung-penduduk.json').read_text(encoding='utf-8'))
kec = json.loads((BASE / 'bandung-kecamatan.json').read_text(encoding='utf-8'))

def norm(s):
    return (s or '').lower().replace(' ','')

lookup = {}
for f in pend['features']:
    p = f.get('properties',{})
    for key in ('WADMKC','NAMOBJ'):
        if p.get(key):
            lookup.setdefault(norm(p.get(key)), []).append(p)

for f in kec['features']:
    props = f.get('properties',{})
    name = props.get('nama_wilayah') or props.get('nama') or ''
    k = norm(name)
    matched = lookup.get(k, [])
    if not matched:
        matched = []
        for x in pend['features']:
            pp = x.get('properties', {})
            n1 = norm(pp.get('WADMKC') or '')
            n2 = norm(pp.get('NAMOBJ') or '')
            if k in n1 or k in n2 or n1 in k or n2 in k:
                matched.append(pp)
    total = 0
    for m in matched:
        jp = m.get('jumlah_pdd') or m.get('jumlah') or 0
        try:
            total += int(jp)
        except:
            try:
                total += int(float(jp))
            except:
                pass
    print(name, '->', total, 'matches:', len(matched))
