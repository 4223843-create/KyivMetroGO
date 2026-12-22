"""Докази для звірки маршрутів з міським ГІС (Linka, 2026-12-22): OSM і розклад Київпастрансу.

    python scripts/pt-evidence.py kyiv.osm.pbf gtfs.zip research/pt-evidence

osm-stops   — усі зупинки OSM з усіма тегами, id, датою останньої зміни й координатами
osm-routes  — route-відношення наземного транспорту: теги й учасники по порядку
osm-streets — назви вулиць (name, old_name, alt_name…) з приблизним місцем
osm-places  — названі об'єкти (заклади, ТЦ, лікарні, станції, місцевості) — для назв зупинок
gtfs        — повні таблиці routes, stops і контрольні зупинки рейсів Київпастрансу
"""
import csv
import gzip
import io
import json
import os
import sys
import zipfile
from collections import Counter, defaultdict

import osmium

pbf, gtfs, out = sys.argv[1:4]
os.makedirs(out, exist_ok=True)
STOP_RW = {'tram_stop', 'platform', 'station', 'halt', 'stop'}
NAME_TAGS = ('name', 'name:uk', 'old_name', 'old_name:uk', 'alt_name', 'official_name', 'short_name', 'loc_name')


def save(name, data):
    p = f'{out}/{name}.json.gz'
    with gzip.open(p, 'wt', encoding='utf-8', compresslevel=9) as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{name}: {len(data)} записів, {os.path.getsize(p) / 1024:.0f} КБ')


def is_stop(t):
    return (t.get('highway') in ('bus_stop', 'platform') or t.get('railway') in STOP_RW
            or t.get('public_transport') in ('platform', 'stop_position', 'station', 'stop_area')
            or t.get('amenity') == 'bus_station' or any('bus_stop' in t.get(k, '') or 'tram_stop' in t.get(k, '')
                                                        for k in ('disused:highway', 'abandoned:highway', 'was:highway', 'disused:railway')))


class Main(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.stops, self.routes, self.places = [], [], []
        self.streets = defaultdict(list)

    @staticmethod
    def mid(w):
        pts = [(n.lon, n.lat) for n in w.nodes if n.location.valid()]
        return [round(sum(p[0] for p in pts) / len(pts), 6), round(sum(p[1] for p in pts) / len(pts), 6)] if pts else None

    def place(self, typ, o, pos):
        t = o.tags
        if pos and ('name' in t or 'old_name' in t) and any(k in t for k in (
                'amenity', 'shop', 'healthcare', 'office', 'tourism', 'leisure', 'landuse', 'place', 'building', 'railway', 'man_made', 'historic', 'aeroway')):
            keep = {k: t[k] for k in NAME_TAGS if k in t}
            keep['_'] = ' '.join(f'{k}={t[k]}' for k in ('amenity', 'shop', 'healthcare', 'office', 'tourism', 'leisure', 'landuse', 'place', 'building', 'railway', 'man_made', 'historic', 'aeroway') if k in t)
            self.places.append([typ + str(o.id), *pos, keep])

    def node(self, n):
        if not n.tags or not n.location.valid():
            return
        pos = [round(n.location.lon, 6), round(n.location.lat, 6)]
        if is_stop(n.tags):
            self.stops.append(['n' + str(n.id), *pos, str(n.timestamp)[:10], dict(n.tags)])
        else:
            self.place('n', n, pos)

    def way(self, w):
        t = w.tags
        if not t:
            return
        if is_stop(t):
            pos = self.mid(w)
            if pos:
                self.stops.append(['w' + str(w.id), *pos, str(w.timestamp)[:10], dict(t)])
        elif 'highway' in t and ('name' in t or 'old_name' in t):
            pos = self.mid(w)
            if pos:
                self.streets[tuple((k, t[k]) for k in NAME_TAGS if k in t)].append(pos)
        else:
            self.place('w', w, self.mid(w) if 'name' in t or 'old_name' in t else None)

    def relation(self, r):
        t = r.tags
        if t.get('type') == 'route' and t.get('route') in ('bus', 'trolleybus', 'tram', 'light_rail', 'share_taxi', 'minibus'):
            self.routes.append({'id': r.id, 'ts': str(r.timestamp)[:10], 'tags': dict(t),
                                'm': [[m.type, m.ref, m.role] for m in r.members]})


h = Main()
h.apply_file(pbf, locations=True, idx='flex_mem')
save('osm-stops', h.stops)
save('osm-routes', h.routes)
save('osm-streets', [[dict(k), len(v), v[:: max(1, len(v) // 6)][:8]] for k, v in h.streets.items()])
save('osm-places', h.places)

if os.path.exists(gtfs):
    z = zipfile.ZipFile(gtfs)
    names = set(z.namelist())
    R = lambda f: list(csv.DictReader(io.TextIOWrapper(z.open(f + '.txt'), encoding='utf-8-sig'))) if f + '.txt' in names else []
    print(sorted(names))
    st = defaultdict(list)
    for r in R('stop_times'):
        st[r['trip_id']].append((int(r['stop_sequence']), r['stop_id']))
    seqs = defaultdict(Counter)
    for t in R('trips'):
        if t['trip_id'] in st:
            seqs[t['route_id'] + '|' + t.get('direction_id', '')][tuple(s for _, s in sorted(st[t['trip_id']]))] += 1
    save('gtfs', {'routes': R('routes'), 'stops': R('stops'), 'feed': R('feed_info'), 'agency': R('agency'),
                  'seqs': {k: [[n, list(s)] for s, n in v.most_common(6)] for k, v in seqs.items()}})
