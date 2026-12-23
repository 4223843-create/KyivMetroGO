"""Базові зупинки й маршрути з OSM для build-ground-routes.py (scripts/data/ground-osm-base.json).

Звідси беруться лише маршрутки й приміські автобуси; муніципальний транспорт — з міського ГІС
(build-gis-routes.py). Запускати вручну, коли треба свіжіші маршрутки, і переглянути різницю:
списки «вже не ходять» (DEAD_MINIBUS, DEAD_OSM_BUS у build-ground-routes.py) звірено зі знімком
OSM від 2026-12-03, у новому можуть з'явитися інші.

    osmium extract -b 30.20,50.30,30.85,50.60 --strategy=complete_ways ukraine-latest.osm.pbf -o kyiv.osm.pbf
    python scripts/build-osm-base.py kyiv.osm.pbf scripts/data/ground-osm-base.json 2026-12-03

Дата — коли знято OSM. Замість .pbf можна дати .json, збережений раніше з --dump файл.json.
Потрібен пакет osmium (лише для .pbf).
"""
import argparse
import json
import math
import re

KIND = {'bus': 'bus', 'trolleybus': 'trolley', 'tram': 'tram', 'share_taxi': 'minibus'}
CLUSTER_M = 250      # платформи з однаковою назвою ближче за це — одна зупинка


def read_pbf(path):
    """Маршрути OSM (relation type=route) з номером: вид, номер, кінцева і зупинки в порядку проїзду."""
    import osmium

    class Relations(osmium.SimpleHandler):
        def __init__(self):
            super().__init__()
            self.routes, self.nodes, self.ways = [], set(), set()

        def relation(self, r):
            t = r.tags
            if t.get('type') != 'route' or t.get('route') not in KIND or not t.get('ref'):
                return
            members = []
            for m in r.members:
                if (m.role or '').startswith(('platform', 'stop')) and m.type in 'nw':
                    members.append((m.type, m.ref, m.role))
                    (self.nodes if m.type == 'n' else self.ways).add(m.ref)
            self.routes.append({'route': t.get('route'), 'ref': t.get('ref'), 'to': t.get('to', ''), 'members': members})

    class Places(osmium.SimpleHandler):
        def __init__(self, nodes, ways):
            super().__init__()
            self.nodes, self.ways, self.at = nodes, ways, {}

        def node(self, n):
            if n.id in self.nodes and n.location.valid():
                self.at['n', n.id] = (n.tags.get('name', ''), round(n.location.lon, 6), round(n.location.lat, 6))

        def way(self, w):
            if w.id not in self.ways:
                return
            pts = [(x.location.lon, x.location.lat) for x in w.nodes if x.location.valid()]
            if pts:
                self.at['w', w.id] = (w.tags.get('name', ''), round(sum(p[0] for p in pts) / len(pts), 6),
                                      round(sum(p[1] for p in pts) / len(pts), 6))

    rel = Relations()
    rel.apply_file(path)
    places = Places(rel.nodes, rel.ways)
    places.apply_file(path, locations=True)
    for r in rel.routes:
        r['stops'] = [[f'{t}{ref}', role, *places.at[t, ref]] for t, ref, role in r.pop('members') if (t, ref) in places.at]
    return rel.routes


def dist(a, b):
    dx = (a[0] - b[0]) * 111320 * math.cos(math.radians(50.45))
    dy = (a[1] - b[1]) * 110540
    return math.hypot(dx, dy)


def clean(name):
    name = re.sub(r'\s+', ' ', str(name or '')).strip()
    return name.replace('"', '«', 1).replace('"', '»', 1) if name.count('"') == 2 else name


def build(osm):
    """Однойменні платформи поруч — одна зупинка посередині між ними."""
    stops, by_name, routes = [], {}, []      # stops: [назва, сума lon, сума lat, кількість платформ]

    def stop_id(name, lon, lat):
        same = by_name.setdefault(re.sub(r'[^\w]', '', name.lower()), [])
        for i in same:
            s = stops[i]
            if dist((s[1] / s[3], s[2] / s[3]), (lon, lat)) < CLUSTER_M:
                s[1] += lon
                s[2] += lat
                s[3] += 1
                return i
        stops.append([name, lon, lat, 1])
        same.append(len(stops) - 1)
        return len(stops) - 1

    for r in osm:
        kind = KIND.get(r['route'])
        if not kind or not r.get('ref'):
            continue
        platforms = [p for p in r['stops'] if p[1].strip().startswith('platform')] or r['stops']
        seq = []
        for _, _, name, lon, lat in platforms:
            name = clean(name)
            if not name or lon is None:
                continue
            i = stop_id(name, lon, lat)
            if not seq or seq[-1] != i:
                seq.append(i)
        if len(seq) >= 2:
            routes.append([kind, str(r['ref']).replace('МТ', ''), clean(r.get('to')), seq])
    return [[name, round(lon / n, 5), round(lat / n, 5)] for name, lon, lat, n in stops], routes


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('osm', help='.osm.pbf Києва або .json від --dump')
    ap.add_argument('out')
    ap.add_argument('date', help='дата знімка OSM, РРРР-ММ-ДД')
    ap.add_argument('--dump', help='зберегти прочитані з .pbf маршрути в .json')
    a = ap.parse_args()
    if a.osm.endswith('.json'):
        with open(a.osm, encoding='utf-8') as f:
            osm = json.load(f)
    else:
        osm = read_pbf(a.osm)
    if a.dump:
        with open(a.dump, 'w', encoding='utf-8') as f:
            json.dump(osm, f, ensure_ascii=False, separators=(',', ':'))
    stops, routes = build(osm)
    note = (f'Базові зупинки й маршрути з OSM ({a.date}) для scripts/build-ground-routes.py: звідси беремо лише '
            'маршрутки й приміські автобуси. Не редагувати вручну.')
    with open(a.out, 'w', encoding='utf-8') as f:
        json.dump({'note': note, 'stops': stops, 'routes': routes}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'зупинок {len(stops)}, маршрутів {len(routes)}')


if __name__ == '__main__':
    main()
