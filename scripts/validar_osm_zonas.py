#!/usr/bin/env python3
"""Check all published cells, geographic coverage and payload integrity."""
import argparse, collections, gzip, hashlib, json, pathlib, math
p=argparse.ArgumentParser();p.add_argument('directory',type=pathlib.Path);args=p.parse_args()
d=args.directory;m=json.loads((d/'manifest.json').read_text())
assert m['schema']=='gv-osm-zonas-v1' and m['snapshot'] and m['license']=='ODbL 1.0'
assert len(m['zones'])==24 and len(m['cells'])>100
assert m['bytes']==sum(r['bytes'] for r in m['cells'].values())<220_000_000
types=collections.Counter()
for key,r in m['cells'].items():
 f=d/r['file'];b=f.read_bytes();assert len(b)==r['bytes'],key
 assert hashlib.sha256(b).hexdigest()==r['sha256'],key
 assert f.name.endswith(r['sha256'][:16]+'.bin')
 content=json.loads(gzip.decompress(b));assert content['schema']==m['schema'] and len(content['features'])==r['features']
 for row in content['features']:
  assert len(row)==5 and row[0] in ('building','water','green','urban','civic','major','road','river','rail','place')
  assert row[3] in ('Point','LineString','MultiLineString','Polygon','MultiPolygon')
  types[row[0]]+=1
for kind in ['building','major','road','water','green','place']:
 assert types[kind]>100,kind
for zone in m['zones']:
 assert zone['cells'] and all(k in m['cells'] for k in zone['cells'])
 assert zone['bytes']==sum(m['cells'][k]['bytes'] for k in zone['cells'])
# Exact known solar and hydro/wind asset coordinates from the operational GeoJSON.
for x,y in [(-70.8708859,-33.4537234),(-70.5634848,-32.8148308),(-70.5583869,-32.816633),(-71.9156501,-37.0679869),(-71.9300484,-37.0676352),(-72.39992,-40.818944),(-72.385284,-40.810006),(-72.314813,-40.647173),(-70.828333,-52.947778),(-70.82874,-52.93611)]:
 key=f'{math.floor(x*20)}_{math.floor(y*20)}'
 assert key in m['cells'],('Activo sin celda',x,y)
 assert any(z['grupo']=='Pecket' and key in z['cells'] for z in m['zones']),('Activo no incluido',x,y)
print(f"Validado: {len(m['zones'])} zonas, {len(m['cells'])} celdas, {m['bytes']/1e6:.1f} MB, {dict(types)}")
