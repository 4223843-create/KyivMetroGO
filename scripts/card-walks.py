"""Пішохідні відстані «вихід метро → зупинка» для карток станцій (connections.stops).

Вхід — scripts/data/card-stop-points.json: points [slug, вихід, lon, lat] і codes — коди зупинок
міського ГІС для кожної точки. Для кожної точки — відстань пішки по мережі OSM (як ground-walks.py) від
свого виходу. Вихід — scripts/data/card-stop-walks.json: [пішки, пряма] для кожної точки.

    python scripts/card-walks.py kyiv.osm.pbf public/stations.json scripts/data/card-stop-points.json scripts/data/card-stop-walks.json
"""
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

_spec = importlib.util.spec_from_file_location('ba', Path(__file__).with_name('build-addresses.py'))
ba = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ba)
xy = ba.xy
SNAP_K, SNAP_MAX_M, LIMIT_M = 6, 150, 30000   # станції швидкісного трамвая — за будь-якої відстані


def main(pbf, stations_path, points_path, out_path):
    data = json.load(open(stations_path, encoding='utf-8-sig'))
    exits = {}
    for s in data['stations']:
        for g in (s.get('exits_catalog') or {}).values():
            for e in g.get('exit_numbers') or []:
                if e.get('coordinates'):
                    exits[(s['slug'], str(e['num']))] = xy(*e['coordinates'])
    pts = json.load(open(points_path, encoding='utf-8'))['points']
    keys = sorted({(p[0], str(p[1])) for p in pts})
    ex_pts = np.array([exits[k] for k in keys])
    st_pts = np.array([xy(p[2], p[3]) for p in pts])

    h = ba.Collector()
    h.apply_file(pbf, locations=True, idx='flex_mem')
    node_xy = np.array(h.node_xy)
    n = len(node_xy)
    g = coo_matrix((h.edges_w, (h.edges_u, h.edges_v)), shape=(n, n)).tocoo()
    _, labels = connected_components(g.tocsr(), directed=False)
    main_ids = np.flatnonzero(labels == np.bincount(labels).argmax())
    tree = cKDTree(node_xy[main_ids])

    def attach(p, base):
        d, i = tree.query(p, k=SNAP_K)
        u, v, w = [], [], []
        for row, (dd, ii) in enumerate(zip(d, i)):
            ok = dd <= SNAP_MAX_M
            ok[0] = True
            for dist_, idx in zip(dd[ok], ii[ok]):
                u.append(base + row); v.append(main_ids[idx]); w.append(max(dist_, 0.1))
        return u, v, w
    su, sv, sw = attach(st_pts, n)
    eu, ev, ew = attach(ex_pts, n + len(st_pts))
    N = n + len(st_pts) + len(ex_pts)
    G = coo_matrix((np.concatenate([g.data, sw, ew]),
                    (np.concatenate([g.row, su, eu]), np.concatenate([g.col, sv, ev]))), shape=(N, N)).tocsr()
    out = []
    for ki, k in enumerate(keys):
        d = dijkstra(G, directed=False, indices=n + len(st_pts) + ki, limit=LIMIT_M)
        for pi, p in enumerate(pts):
            if (p[0], str(p[1])) == k:
                straight = float(np.hypot(*(ex_pts[ki] - st_pts[pi])))
                w = d[n + pi]
                out.append([pi, round(max(w, straight)) if np.isfinite(w) else None, round(straight)])
    out.sort()
    json.dump([o[1:] for o in out], open(out_path, 'w'), separators=(',', ':'))
    r = np.array([o[1] / max(o[2], 1) for o in out if o[1]])
    print(f'точок {len(out)}, без шляху {sum(o[1] is None for o in out)}; пішки/пряма: медіана {np.median(r):.2f}, 90% {np.percentile(r, 90):.2f}')


if __name__ == '__main__':
    main(*sys.argv[1:5])
