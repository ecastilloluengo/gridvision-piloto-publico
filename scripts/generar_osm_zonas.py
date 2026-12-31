#!/usr/bin/env python3
"""Generate independently downloadable reference map cells from a Geofabrik OSM extract.
Data source ODbL; no tile-server requests. Deterministic gzip, content-addressed files.
"""
import argparse, collections, gzip, hashlib, json, math, pathlib, tempfile
import osmium
from shapely.geometry import shape, mapping, Point, LineString
from shapely import clip_by_rect
from shapely.errors import GEOSException

STEP=20 # 0.05 degrees
SCHEMA='gv-osm-zonas-v1'
SOURCE='https://download.geofabrik.de/south-america/chile-latest.osm.pbf'
def grid(bbox):
    a,b,c,d=bbox
    return {(x,y) for x in range(math.floor(a*STEP),math.ceil(c*STEP)) for y in range(math.floor(b*STEP),math.ceil(d*STEP))}
def bbox_cell(c):
    x,y=c
    return (x/STEP,y/STEP,(x+1)/STEP,(y+1)/STEP)
def jbytes(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()
def classification(t,area=False):
    if area:
        if t.get('building') not in (None,'no'):return 'building'
        if t.get('natural') in ('water','wetland') or t.get('water') or t.get('waterway')=='riverbank' or t.get('landuse')=='reservoir':return 'water'
        if t.get('leisure') in ('park','garden','nature_reserve','pitch','golf_course') or t.get('natural') in ('wood','scrub','grassland') or t.get('landuse') in ('forest','grass','meadow','recreation_ground','village_green','orchard','cemetery'):return 'green'
        if t.get('landuse') in ('residential','commercial','industrial','retail','brownfield','construction'):return 'urban'
        if t.get('amenity') in ('school','university','hospital','college'):return 'civic'
    else:
        h=t.get('highway')
        if h in ('motorway','trunk','primary','secondary','tertiary','motorway_link','trunk_link','primary_link','secondary_link','tertiary_link'):return 'major'
        if h in ('residential','unclassified','living_street','service','road','track','pedestrian','cycleway','footway','path','steps'):return 'road'
        if t.get('waterway') in ('river','stream','canal','ditch','drain'):return 'river'
        if t.get('railway') in ('rail','light_rail','tram'):return 'rail'
    return None

def generate(pbf,config,out):
    zones=json.loads(config.read_text())
    cells=set().union(*(grid(z['bbox']) for z in zones))
    cell_rows=collections.defaultdict(list)
    counts=collections.Counter()
    # For a large country's extract, fast bounding checks precede geometry construction.
    minx=min(x for x,y in cells);maxx=max(x for x,y in cells)
    miny=min(y for x,y in cells);maxy=max(y for x,y in cells)
    def selected(bounds):
        x1,y1,x2,y2=bounds
        ix=max(minx,math.floor(x1*STEP));ax=min(maxx,math.floor(x2*STEP))
        iy=max(miny,math.floor(y1*STEP));ay=min(maxy,math.floor(y2*STEP))
        return [(x,y) for x in range(ix,ax+1) for y in range(iy,ay+1) if (x,y) in cells]
    def bounds_coords(coords):
        xs,ys=zip(*coords);return min(xs),min(ys),max(xs),max(ys)
    factory=osmium.geom.GeoJSONFactory()
    class Handler(osmium.SimpleHandler):
        def add(self,geom,kind,name,subtype='',target=None):
            if geom.is_empty:return
            cc=selected(geom.bounds) if target is None else target
            for c in cc:
                try:
                    piece=geom if len(cc)==1 and geom.geom_type=='Point' else clip_by_rect(geom,*bbox_cell(c))
                    if piece.is_empty:continue
                    if piece.geom_type=='GeometryCollection':continue
                    # Retain 0.1 m precision; remove excessive coordinates on national/rural polygons.
                    # GeoJSON rounding uses JSON compact strings to avoid huge float tails.
                    g=mapping(piece)
                    def tidy(a):
                        if isinstance(a,(float,int)):return round(a,6)
                        return [tidy(x) for x in a]
                    cell_rows[c].append((kind,name[:160],subtype,g['type'],tidy(g['coordinates'])))
                    counts[kind]+=1
                except (ValueError,TypeError,GEOSException):continue
        def node(self,n):
            t=n.tags;place=t.get('place');name=t.get('name','')
            if not name or place not in ('city','town','village','hamlet','suburb','neighbourhood','locality'):return
            if not n.location.valid():return
            lon,lat=n.location.lon,n.location.lat;c=(math.floor(lon*STEP),math.floor(lat*STEP))
            if c in cells:self.add(Point(lon,lat),'place',name,place,[c])
        def way(self,w):
            t=w.tags;kind=classification(t)
            if not kind:return
            try:
                coords=[(n.lon,n.lat) for n in w.nodes]
                if len(coords)<2:return
                cc=selected(bounds_coords(coords))
                if cc:self.add(LineString(coords),kind,t.get('name',''),t.get('highway',''),cc)
            except (osmium.InvalidLocationError,ValueError):return
        def area(self,a):
            t=a.tags;kind=classification(t,True)
            if not kind:return
            try:
                # Outer rings allow bounding checks without materializing all of Chile.
                coords=[(n.lon,n.lat) for ring in a.outer_rings() for n in ring]
                if not coords:return
                cc=selected(bounds_coords(coords))
                if cc:self.add(shape(json.loads(factory.create_multipolygon(a))),kind,t.get('name',''),'',cc)
            except (osmium.InvalidLocationError,RuntimeError,ValueError,GEOSException):return
    reader=osmium.io.Reader(str(pbf));snapshot=reader.header().get('osmosis_replication_timestamp');reader.close()
    # Disk-backed location index avoids high RAM use on GitHub Actions.
    with tempfile.TemporaryDirectory() as temp:
        Handler().apply_file(str(pbf),locations=True,idx='sparse_file_array,'+temp+'/nodes.idx')
    out.mkdir(parents=True,exist_ok=True)
    records={}
    for cell in sorted(cells):
        rows=cell_rows[cell]
        if not rows:continue
        # deterministic input order is preserved within each cell.
        payload=jbytes({'schema':SCHEMA,'features':rows})
        compressed=gzip.compress(payload,compresslevel=6,mtime=0)
        sha=hashlib.sha256(compressed).hexdigest()
        key=f'{cell[0]}_{cell[1]}'
        file=f'celda_{key}_{sha[:16]}.bin'
        (out/file).write_bytes(compressed)
        records[key]={'file':file,'bbox':bbox_cell(cell),'bytes':len(compressed),'sha256':sha,'features':len(rows)}
    for z in zones:
        z['cells']=[f'{x}_{y}' for x,y in sorted(grid(z['bbox'])) if f'{x}_{y}' in records]
        z['bytes']=sum(records[k]['bytes'] for k in z['cells'])
        if not z['cells']:raise RuntimeError('Zona vacía: '+z['id'])
    total=sum(r['bytes'] for r in records.values())
    if total>220_000_000:raise RuntimeError(f'Paquete supera límite de publicación: {total}')
    manifest={'schema':SCHEMA,'snapshot':snapshot,'source':SOURCE,'license':'ODbL 1.0','attribution':'© OpenStreetMap contributors','cells':records,'zones':zones,'bytes':total,'counts':counts}
    (out/'manifest.json').write_bytes(jbytes(manifest))
    print(f'{len(zones)} zonas, {len(records)} celdas, {total/1e6:.1f} MB, {dict(counts)}')
    for z in zones:print(z['id'],len(z['cells']),round(z['bytes']/1e6,2),'MB')
    return manifest
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('pbf',type=pathlib.Path);p.add_argument('--zones',type=pathlib.Path,default=pathlib.Path('data/offline/osm-zonas-v1/zonas.json'));p.add_argument('--out',type=pathlib.Path,default=pathlib.Path('data/offline/osm-zonas-v1'))
    args=p.parse_args();generate(args.pbf,args.zones,args.out)
