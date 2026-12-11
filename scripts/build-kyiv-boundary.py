#!/usr/bin/env python3
"""Межа міста Київ для кнопки «Поточне місцезнаходження» (public/kyiv-boundary.json).

Береться з OSM: адміністративна межа з ISO3166-2=UA-30 (м. Київ). Контур
спрощується (~20 м), щоб файл був малим; для «в Києві чи ні» цього досить.

Запуск (див. .github/workflows/kyiv-boundary.yml):
  osmium tags-filter ukraine.osm.pbf r/ISO3166-2=UA-30 -o kyiv-rel.osm.pbf
  python3 scripts/build-kyiv-boundary.py kyiv-rel.osm.pbf public/kyiv-boundary.json

Формат виходу (schema 1):
  { "schema": 1, "version": 20261211, "source": "...",
    "rings": [[[lon, lat], ...], ...] }
  Усі кільця (зовнішні й дірки) разом: точка в місті, якщо її перетинає
  непарна кількість кілець (правило even-odd).
"""
import json
import sys
import time

import osmium
from shapely import wkb
from shapely.geometry import MultiPolygon

SIMPLIFY_DEG = 0.0002   # ~15–20 м


class Boundary(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.geoms = []
        self.fab = osmium.geom.WKBFactory()

    def area(self, a):
        if a.from_way() or a.tags.get('ISO3166-2') != 'UA-30':
            return
        if a.tags.get('boundary') != 'administrative':
            return
        self.geoms.append(wkb.loads(self.fab.create_multipolygon(a), hex=True))


def main(src, dst):
    h = Boundary()
    h.apply_file(src, locations=True)
    if len(h.geoms) != 1:
        sys.exit(f'очікувалась одна межа UA-30, знайдено {len(h.geoms)}')
    geom = h.geoms[0].simplify(SIMPLIFY_DEG, preserve_topology=True)
    polys = geom.geoms if isinstance(geom, MultiPolygon) else [geom]
    rings = []
    for p in polys:
        for ring in [p.exterior, *p.interiors]:
            pts = [[round(x, 5), round(y, 5)] for x, y in ring.coords[:-1]]
            if len(pts) >= 3:
                rings.append(pts)
    out = {
        'schema': 1,
        'version': int(time.strftime('%Y%m%d')),
        'source': '© OpenStreetMap contributors, ODbL (ISO3166-2=UA-30)',
        'rings': rings,
    }
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    print(f'{len(rings)} кілець, {sum(map(len, rings))} точок, площа {h.geoms[0].area:.4f}°²')


if __name__ == '__main__':
    main(*sys.argv[1:3])
