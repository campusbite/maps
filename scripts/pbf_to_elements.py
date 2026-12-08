"""Turn small OpenStreetMap extracts (one .osm.pbf per campus, cut by
`osmium extract`) into the same element JSON the Overpass API returns, so
assets/js/osm-core.js can build the campus map the same way.

usage: python3 scripts/pbf_to_elements.py <dir with SLUG.osm.pbf> <out dir>
"""
import json
import os
import re
import sys

import osmium

KEEP = {'building', 'name', 'name:en', 'short_name', 'alt_name', 'amenity', 'highway', 'leisure',
        'landuse', 'natural', 'waterway', 'opening_hours', 'cuisine', 'brand'}
ROADS = re.compile(r'^(primary|secondary|tertiary|residential|unclassified|service|pedestrian|footway|path|cycleway|living_street|steps|track)$')
LEISURE = re.compile(r'^(pitch|park|garden|stadium|track|sports_centre|common)$')
LANDUSE = re.compile(r'^(grass|recreation_ground|forest|meadow|village_green)$')
NATURAL = re.compile(r'^(water|wood|scrub)$')
FOOD = re.compile(r'^(food_court|restaurant|cafe|fast_food|canteen|ice_cream)$')
CAMPUS = re.compile(r'^(university|college)$')


def wanted(t):
    a = t.get('amenity', '')
    return bool(t.get('building') or ROADS.match(t.get('highway', '')) or LEISURE.match(t.get('leisure', ''))
                or LANDUSE.match(t.get('landuse', '')) or NATURAL.match(t.get('natural', ''))
                or t.get('waterway') == 'riverbank' or a == 'parking' or FOOD.match(a) or CAMPUS.match(a))


def tags_of(o):
    return {t.k: t.v for t in o.tags if t.k in KEEP}


class Collect(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.els = []

    def node(self, n):
        t = {x.k: x.v for x in n.tags}
        if FOOD.match(t.get('amenity', '')) and t.get('name') and n.location.valid():
            self.els.append({'type': 'node', 'id': n.id, 'lat': n.location.lat, 'lon': n.location.lon, 'tags': tags_of(n)})

    def way(self, w):
        t = {x.k: x.v for x in w.tags}
        if not wanted(t):
            return
        geom = [{'lat': nd.location.lat, 'lon': nd.location.lon} for nd in w.nodes if nd.location.valid()]
        if len(geom) > 1:
            self.els.append({'type': 'way', 'id': w.id, 'tags': tags_of(w), 'geometry': geom})

    def area(self, a):
        if a.from_way():
            return  # closed ways already came through way()
        t = {x.k: x.v for x in a.tags}
        if not wanted(t):
            return
        members = []
        for outer in a.outer_rings():
            members.append({'type': 'way', 'role': 'outer', 'geometry': [{'lat': p.lat, 'lon': p.lon} for p in outer]})
            for inner in a.inner_rings(outer):
                members.append({'type': 'way', 'role': 'inner', 'geometry': [{'lat': p.lat, 'lon': p.lon} for p in inner]})
        if members:
            self.els.append({'type': 'relation', 'id': a.orig_id(), 'tags': tags_of(a), 'members': members})


def main(src, out):
    os.makedirs(out, exist_ok=True)
    files = sorted(f for f in os.listdir(src) if f.endswith('.osm.pbf') or f.endswith('.osm'))
    for f in files:
        slug = f.split('.osm')[0]
        h = Collect()
        try:
            h.apply_file(os.path.join(src, f), locations=True, idx='flex_mem')
        except Exception as e:  # one bad extract must not stop the state
            print(f'skip {slug}: {e}')
            continue
        with open(os.path.join(out, slug + '.json'), 'w') as fh:
            json.dump(h.els, fh, separators=(',', ':'))
        print(f'raw  {slug}: {len(h.els)} elements')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
