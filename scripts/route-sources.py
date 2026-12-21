"""Сирі дані двох незалежних джерел про маршрути наземного транспорту Києва — для звірки.

    python scripts/route-sources.py gtfs.zip kyiv.osm.pbf research/route-sources.json

kpt — розклад Київпастрансу (GTFS): маршрут, вид, назва, напрямки з трасою (shape),
      контрольними зупинками й кількістю рейсів, дати дії календаря.
osm — route-відношення OSM (bus/trolleybus/tram/share_taxi/minibus): номер, from/to,
      зупинки з координатами й id ліній траси; ways — координати цих ліній.
"""
import csv
import io
import json
import math
import sys
import zipfile
from collections import Counter, defaultdict

import osmium

KIND = {'0': 'tram', '11': 'trolley', '3': 'bus', '800': 'trolley'}
KX = 111320 * math.cos(math.radians(50.45))
KY = 110540


def thin(pts, step=12):
    out = []
    for lon, lat in pts:
        if out and math.hypot((lon - out[-1][0]) * KX, (lat - out[-1][1]) * KY) < step:
            continue
        out.append([round(lon, 5), round(lat, 5)])
    if pts and out[-1] != [round(pts[-1][0], 5), round(pts[-1][1], 5)]:
        out.append([round(pts[-1][0], 5), round(pts[-1][1], 5)])
    return out


def kpt_part(path):
    z = zipfile.ZipFile(path)
    names = set(z.namelist())
    R = lambda f: list(csv.DictReader(io.TextIOWrapper(z.open(f + '.txt'), encoding='utf-8-sig'))) if f + '.txt' in names else []
    routes = {r['route_id']: r for r in R('routes')}
    stops = {s['stop_id']: [s['stop_name'], round(float(s['stop_lon']), 6), round(float(s['stop_lat']), 6)] for s in R('stops')}
    cal = {c['service_id']: [c.get('start_date', ''), c.get('end_date', '')] for c in R('calendar')}
    tst = defaultdict(list)
    for r in R('stop_times'):
        tst[r['trip_id']].append((int(r['stop_sequence']), r['stop_id']))
    shp = defaultdict(list)
    for r in R('shapes'):
        shp[r['shape_id']].append((int(r['shape_pt_sequence']), float(r['shape_pt_lon']), float(r['shape_pt_lat'])))
    shp = {k: thin([(a, b) for _, a, b in sorted(v)]) for k, v in shp.items()}
    out = {}
    for t in R('trips'):
        rt = routes.get(t['route_id'])
        if not rt or t['trip_id'] not in tst:
            continue
        e = out.setdefault(t['route_id'], {'ref': rt['route_short_name'].strip(), 'type': rt['route_type'],
                                           'kind': KIND.get(rt['route_type'], rt['route_type']),
                                           'name': rt.get('route_long_name', ''), 'dirs': {}, 'dates': set()})
        d = e['dirs'].setdefault(t.get('direction_id', '0'), {'shapes': Counter(), 'stops': Counter(), 'trips': 0, 'head': Counter()})
        d['trips'] += 1
        d['shapes'][t.get('shape_id', '')] += 1
        d['head'][t.get('trip_headsign', '')] += 1
        d['stops'][tuple(s for _, s in sorted(tst[t['trip_id']]))] += 1
        if t['service_id'] in cal:
            e['dates'].add(tuple(cal[t['service_id']]))
    res = []
    for rid, e in out.items():
        dirs = []
        for did, d in sorted(e['dirs'].items()):
            dirs.append({'dir': did, 'trips': d['trips'], 'head': d['head'].most_common(1)[0][0],
                         'shapes': [shp.get(s, []) for s, _ in d['shapes'].most_common(3)],
                         'stops': [[stops[s] for s in seq if s in stops] for seq, _ in d['stops'].most_common(3)]})
        res.append({'id': rid, 'ref': e['ref'], 'type': e['type'], 'kind': e['kind'], 'name': e['name'],
                    'dates': sorted(e['dates']), 'dirs': dirs})
    feed = R('feed_info')
    return res, (feed[0] if feed else {})


OSM_KINDS = {'bus', 'trolleybus', 'tram', 'share_taxi', 'minibus'}


class Rels(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.routes, self.nodes, self.ways = [], set(), set()

    def relation(self, r):
        t = r.tags
        if t.get('type') != 'route' or t.get('route') not in OSM_KINDS or not t.get('ref'):
            return
        stops, line = [], []
        for m in r.members:
            role = m.role or ''
            if role.startswith('platform') or role.startswith('stop'):
                if m.type in 'nw':
                    stops.append([m.type, m.ref, role])
                    (self.nodes if m.type == 'n' else self.ways).add(m.ref)
            elif m.type == 'w':
                line.append(m.ref)
                self.ways.add(m.ref)
        self.routes.append({'id': r.id, 'route': t.get('route'), 'ref': t.get('ref'), 'name': t.get('name', ''),
                            'from': t.get('from', ''), 'to': t.get('to', ''), 'operator': t.get('operator', ''),
                            'network': t.get('network', ''), 'disused': t.get('disused', ''),
                            'check_date': t.get('check_date', ''), 'stops': stops, 'line': line})


class Geo(osmium.SimpleHandler):
    def __init__(self, nodes, ways):
        super().__init__()
        self.want_n, self.want_w, self.pos, self.names, self.wl = nodes, ways, {}, {}, {}

    def node(self, n):
        if n.id in self.want_n and n.location.valid():
            self.pos[('n', n.id)] = [round(n.location.lon, 6), round(n.location.lat, 6)]
            self.names[('n', n.id)] = n.tags.get('name', '')

    def way(self, w):
        if w.id not in self.want_w:
            return
        pts = [(x.location.lon, x.location.lat) for x in w.nodes if x.location.valid()]
        if pts:
            self.wl[w.id] = thin(pts, 8)
            self.pos[('w', w.id)] = [round(sum(p[0] for p in pts) / len(pts), 6), round(sum(p[1] for p in pts) / len(pts), 6)]
            self.names[('w', w.id)] = w.tags.get('name', '')


def osm_part(path):
    rels = Rels()
    rels.apply_file(path)
    geo = Geo(rels.nodes, rels.ways)
    geo.apply_file(path, locations=True)
    used = set()
    for r in rels.routes:
        r['stops'] = [[geo.names.get((t, i), ''), *geo.pos[(t, i)], role] for t, i, role in r['stops'] if (t, i) in geo.pos]
        r['line'] = [w for w in r['line'] if w in geo.wl]
        used.update(r['line'])
    return rels.routes, {str(w): geo.wl[w] for w in used}


kpt, feed = kpt_part(sys.argv[1])
osm, ways = osm_part(sys.argv[2])
json.dump({'feed': feed, 'kpt': kpt, 'osm': osm, 'ways': ways}, open(sys.argv[3], 'w', encoding='utf-8'),
          ensure_ascii=False, separators=(',', ':'))
print(f'КП: {len(kpt)} маршрутів; OSM: {len(osm)} відношень, {len(ways)} ліній')
