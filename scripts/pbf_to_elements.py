"""Read one OpenStreetMap state/province file and write, for every campus in
it, the nearby elements in the same JSON shape the Overpass API returns, so
assets/js/osm-core.js builds the campus map the same way.

One streaming pass per state, low memory: untagged objects are dropped in C++
(KeyFilter), and each kept object is sorted into the campus boxes it touches
through a coarse grid.

usage: python3 scripts/pbf_to_elements.py <state.osm.pbf> <campuses.json> <out dir>
       campuses.json: [{"slug":..,"lat":..,"lng":..}, ...]
"""
import json
import math
import os
import re
import sys
from collections import defaultdict

import osmium

KEEP = {'building', 'name', 'name:en', 'short_name', 'alt_name', 'amenity', 'highway', 'leisure',
        'landuse', 'natural', 'waterway', 'opening_hours', 'cuisine', 'brand'}
ROADS = re.compile(r'^(primary|secondary|tertiary|residential|unclassified|service|pedestrian|footway|path|cycleway|living_street|steps|track)$')
LEISURE = re.compile(r'^(pitch|park|garden|stadium|track|sports_centre|common)$')
LANDUSE = re.compile(r'^(grass|recreation_ground|forest|meadow|village_green)$')
NATURAL = re.compile(r'^(water|wood|scrub)$')
FOOD = re.compile(r'^(food_court|restaurant|cafe|fast_food|canteen|ice_cream)$')
CAMPUS = re.compile(r'^(university|college)$')
HALF = 0.024   # box half-size in degrees of latitude (about 2.7 km)
CELL = 0.1     # grid cell size in degrees


def wanted(t):
    a = t.get('amenity', '')
    return bool(t.get('building') or ROADS.match(t.get('highway', '')) or LEISURE.match(t.get('leisure', ''))
                or LANDUSE.match(t.get('landuse', '')) or NATURAL.match(t.get('natural', ''))
                or t.get('waterway') == 'riverbank' or a == 'parking' or FOOD.match(a) or CAMPUS.match(a))


def main(pbf, campus_file, out):
    os.makedirs(out, exist_ok=True)
    campuses = json.load(open(campus_file))
    boxes = []
    grid = defaultdict(list)
    for i, c in enumerate(campuses):
        dl = HALF / math.cos(math.radians(c['lat']))
        b = (c['lat'] - HALF, c['lng'] - dl, c['lat'] + HALF, c['lng'] + dl)
        boxes.append(b)
        for gy in range(math.floor(b[0] / CELL), math.floor(b[2] / CELL) + 1):
            for gx in range(math.floor(b[1] / CELL), math.floor(b[3] / CELL) + 1):
                grid[(gy, gx)].append(i)
    found = [[] for _ in campuses]

    def hits(points):
        """campus indexes whose box contains any of these (lat, lon) points"""
        res = set()
        step = max(1, len(points) // 24)
        for la, lo in points[::step] + points[-1:]:
            for i in grid.get((math.floor(la / CELL), math.floor(lo / CELL)), ()):
                b = boxes[i]
                if b[0] <= la <= b[2] and b[1] <= lo <= b[3]:
                    res.add(i)
        return res

    def tags_of(o):
        return {t.k: t.v for t in o.tags if t.k in KEEP}

    cells = set(grid)

    def near(loc):
        return (math.floor(loc.lat / CELL), math.floor(loc.lon / CELL)) in cells

    keys = ('building', 'highway', 'leisure', 'landuse', 'natural', 'waterway', 'amenity')
    fp = osmium.FileProcessor(pbf).with_locations('sparse_mem_array').with_areas().with_filter(osmium.filter.KeyFilter(*keys))
    n = 0
    for o in fp:
        n += 1
        if o.is_way():
            # cheap test first: is any sampled node in a grid cell near a campus?
            nodes = o.nodes
            m = len(nodes)
            if m < 2:
                continue
            step = max(1, m // 12)
            close = False
            for k in range(0, m, step):
                loc = nodes[k].location
                if loc.valid() and near(loc):
                    close = True
                    break
            if not close:
                last = nodes[m - 1].location
                if not (last.valid() and near(last)):
                    continue
            t = {x.k: x.v for x in o.tags}
            if not wanted(t):
                continue
            pts = [(nd.location.lat, nd.location.lon) for nd in nodes if nd.location.valid()]
            if len(pts) < 2:
                continue
            idx = hits(pts)
            if idx:
                el = {'type': 'way', 'id': o.id, 'tags': tags_of(o), 'geometry': [{'lat': a, 'lon': b} for a, b in pts]}
                for i in idx:
                    found[i].append(el)
        elif o.is_node():
            loc = o.location
            if not (loc.valid() and near(loc)):
                continue
            a = o.tags.get('amenity')
            if not a or not FOOD.match(a) or 'name' not in o.tags:
                continue
            pt = (loc.lat, loc.lon)
            for i in hits([pt]):
                found[i].append({'type': 'node', 'id': o.id, 'lat': pt[0], 'lon': pt[1], 'tags': tags_of(o)})
        elif o.is_area():
            if o.from_way():
                continue  # closed ways already came through as ways
            t = {x.k: x.v for x in o.tags}
            if not wanted(t):
                continue
            members, pts = [], []
            for outer in o.outer_rings():
                ring = [(p.lat, p.lon) for p in outer]
                pts += ring
                members.append({'type': 'way', 'role': 'outer', 'geometry': [{'lat': a, 'lon': b} for a, b in ring]})
                for inner in o.inner_rings(outer):
                    members.append({'type': 'way', 'role': 'inner', 'geometry': [{'lat': p.lat, 'lon': p.lon} for p in inner]})
            idx = hits(pts) if pts else set()
            if idx:
                el = {'type': 'relation', 'id': o.orig_id(), 'tags': tags_of(o), 'members': members}
                for i in idx:
                    found[i].append(el)

    for c, els in zip(campuses, found):
        with open(os.path.join(out, c['slug'] + '.json'), 'w') as fh:
            json.dump(els, fh, separators=(',', ':'))
        print(f"raw  {c['slug']}: {len(els)} elements")
    print(f'read {n} tagged objects')


if __name__ == '__main__':
    main(*sys.argv[1:4])
