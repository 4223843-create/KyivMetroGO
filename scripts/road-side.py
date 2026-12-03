"""Найближчі до точок зупинок ділянки доріг OSM (для напрямку руху за правостороннім рухом).

    python scripts/road-side.py kyiv.osm.pbf scripts/road-side-points.json road-side.json
Для кожної точки: до 4 найближчих ділянок (≤ 45 м) різних доріг:
way id, highway, name, oneway, курс ділянки (0 = північ), відстань, бік (L/R відносно напрямку лінії).
"""
import json, math, sys
import osmium

ROADS = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential',
         'service', 'busway', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link',
         'tertiary_link', 'living_street', 'road'}
pts = json.load(open(sys.argv[2]))
K = 111320 * math.cos(math.radians(50.45))

def xy(lon, lat):
    return lon * K, lat * 110540

P = {k: xy(*v) for k, v in pts.items()}
res = {k: [] for k in pts}


class H(osmium.SimpleHandler):
    def way(self, w):
        hw = w.tags.get('highway')
        if hw not in ROADS and w.tags.get('railway') != 'tram':
            return
        try:
            nodes = [xy(n.location.lon, n.location.lat) for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        xs = [n[0] for n in nodes]; ys = [n[1] for n in nodes]
        if not xs:
            return
        x0, x1, y0, y1 = min(xs) - 50, max(xs) + 50, min(ys) - 50, max(ys) + 50
        near = [(k, p) for k, p in P.items() if x0 <= p[0] <= x1 and y0 <= p[1] <= y1]
        for k, (px, py) in near:
            best = None
            for (ax, ay), (bx, by) in zip(nodes, nodes[1:]):
                dx, dy = bx - ax, by - ay
                L2 = dx * dx + dy * dy
                if not L2:
                    continue
                t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
                d = math.hypot(ax + t * dx - px, ay + t * dy - py)
                if d <= 45 and (best is None or d < best[0]):
                    cross = dx * (py - ay) - dy * (px - ax)
                    best = (d, math.degrees(math.atan2(dx, dy)) % 360, 'L' if cross > 0 else 'R')
            if best:
                res[k].append({'way': w.id, 'highway': hw or 'tram', 'name': w.tags.get('name', ''),
                               'oneway': w.tags.get('oneway', ''), 'junction': w.tags.get('junction', ''),
                               'lanes': w.tags.get('lanes', ''), 'dist': round(best[0], 1),
                               'bearing': round(best[1]), 'side': best[2]})


H().apply_file(sys.argv[1], locations=True)
for k in res:
    res[k].sort(key=lambda x: x['dist'])
json.dump(res, open(sys.argv[3], 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(len(res), sum(1 for v in res.values() if v))
