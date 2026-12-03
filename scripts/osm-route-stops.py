"""Зупинки маршрутів наземного транспорту Києва з OSM (у порядку проїзду).

Для кожного route-відношення (bus/trolleybus/tram/share_taxi/minibus) з номером:
вид, номер, from/to/name і впорядкований список зупинок (роль platform*/stop*,
координати точки або центр лінії/полігону). Потрібно, щоб знайти кінцеві зупинки.

    python scripts/osm-route-stops.py kyiv.osm.pbf research/osm-route-stops.json
"""
import json
import sys

import osmium

KINDS = {'bus', 'trolleybus', 'tram', 'share_taxi', 'minibus'}


class Rels(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.routes, self.nodes, self.ways = [], set(), set()

    def relation(self, r):
        t = r.tags
        if t.get('type') != 'route' or t.get('route') not in KINDS or not t.get('ref'):
            return
        members = []
        for m in r.members:
            role = m.role or ''
            if not (role.startswith('platform') or role.startswith('stop')) or m.type not in 'nw':
                continue
            members.append([m.type, m.ref, role])
            (self.nodes if m.type == 'n' else self.ways).add(m.ref)
        self.routes.append({'id': r.id, 'route': t.get('route'), 'ref': t.get('ref'),
                            'name': t.get('name', ''), 'from': t.get('from', ''), 'to': t.get('to', ''),
                            'members': members})


class Geo(osmium.SimpleHandler):
    def __init__(self, nodes, ways):
        super().__init__()
        self.want_n, self.want_w, self.pos, self.names = nodes, ways, {}, {}

    def node(self, n):
        if n.id in self.want_n and n.location.valid():
            self.pos[('n', n.id)] = [round(n.location.lon, 6), round(n.location.lat, 6)]
            self.names[('n', n.id)] = n.tags.get('name', '')

    def way(self, w):
        if w.id not in self.want_w:
            return
        pts = [(x.location.lon, x.location.lat) for x in w.nodes if x.location.valid()]
        if pts:
            self.pos[('w', w.id)] = [round(sum(p[0] for p in pts) / len(pts), 6),
                                     round(sum(p[1] for p in pts) / len(pts), 6)]
            self.names[('w', w.id)] = w.tags.get('name', '')


rels = Rels()
rels.apply_file(sys.argv[1])
geo = Geo(rels.nodes, rels.ways)
geo.apply_file(sys.argv[1], locations=True)
out = []
for r in rels.routes:
    stops = []
    for typ, ref, role in r.pop('members'):
        k = (typ, ref)
        if k in geo.pos:
            stops.append([typ + str(ref), role, geo.names.get(k, ''), *geo.pos[k]])
    r['stops'] = stops
    out.append(r)
json.dump(out, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(f'маршрутів {len(out)}, зупинок {sum(len(r["stops"]) for r in out)}')
