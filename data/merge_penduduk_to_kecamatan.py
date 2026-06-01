import json
from pathlib import Path

BASE = Path(__file__).resolve().parent
penduduk_path = BASE / 'bandung-penduduk.json'
kec_path = BASE / 'bandung-kecamatan.json'
out_path = BASE / 'bandung-merged.json'

def load(path):
    return json.loads(path.read_text(encoding='utf-8'))

def normalize(name):
    if not name:
        return ''
    return ''.join(name.lower().split())

def main():
    penduduk = load(penduduk_path)
    kec = load(kec_path)

    # build lookup from penduduk by WADMKC, NAMOBJ
    lookup = {}
    for f in penduduk.get('features', []):
        props = f.get('properties', {})
        for key in ('WADMKC', 'NAMOBJ'):
            if props.get(key):
                lookup.setdefault(normalize(props.get(key)), []).append(props)

    merged = {'type': 'FeatureCollection', 'features': []}

    for f in kec.get('features', []):
        props = dict(f.get('properties', {}))
        name = props.get('nama_wilayah') or props.get('nama') or ''
        norm = normalize(name)

        matched = lookup.get(norm, [])

        # prefer first match; aggregate if multiple
        if matched:
            # if there are multiple, sum jumlah_pdd
            jumlah = 0
            luas = None
            for m in matched:
                jp = m.get('jumlah_pdd') or m.get('jumlah') or 0
                try:
                    jumlah += float(jp)
                except Exception:
                    pass
                if luas is None and m.get('luas') is not None:
                    luas = m.get('luas')

            props['jumlah_pdd'] = int(jumlah) if jumlah else None
            if luas is not None:
                props['luas'] = luas
            # keep original penduduk names for compatibility
            props['WADMKC'] = name
            props['NAMOBJ'] = name
        else:
            props['jumlah_pdd'] = None
            props['WADMKC'] = name
            props['NAMOBJ'] = name

        # ensure geometry is present
        geom = f.get('geometry')
        merged['features'].append({'type': 'Feature', 'properties': props, 'geometry': geom})

    out_path.write_text(json.dumps(merged, ensure_ascii=False))
    print('Wrote', out_path)

if __name__ == '__main__':
    main()
