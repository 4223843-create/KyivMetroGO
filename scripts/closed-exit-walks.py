#!/usr/bin/env python3
"""Піші відстані від будинків (координати з addresses-geo.json) до ВІДКРИТИХ виходів
станцій, чиї виходи в addresses.json тепер закриті (Linka 2026-12-22: Житомирська 6, 7,
Лукʼянівська 2). Поки міський ГІС недоступний, повний перерахунок addresses.json
неможливий — цим латаємо лише зачеплені будинки (scripts/patch-closed-exits.py).

  python scripts/closed-exit-walks.py kyiv.osm.pbf public/stations.json \
      research/closed-exit-houses.json research/closed-exit-walks.json
"""
import importlib.util, json, os, sys
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

_spec = importlib.util.spec_from_file_location(
    'ba', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build-addresses.py'))
ba = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ba)


def main(pbf, stations_path, houses_path, out_path):
    h = ba.Collector()
    h.apply_file(pbf, locations=True, idx='flex_mem')
    n = len(h.node_xy)
    xy = np.array(h.node_xy)
    base = coo_matrix((h.edges_w, (h.edges_u, h.edges_v)), shape=(n, n))
    _, lab = connected_components(base, directed=False)
    main_ids = np.flatnonzero(lab == np.bincount(lab).argmax())
    tree = cKDTree(xy[main_ids])
    graph = base.tocsr()

    houses = json.load(open(houses_path, encoding='utf-8'))
    slugs = sorted({s for x in houses for s in x['slugs']})
    exits = [e for e in ba.load_exits(stations_path) if e[0] in slugs]   # лише відкриті
    print('відкриті виходи:', [f'{e[0]} {e[1]}' for e in exits])
    hd, hi = tree.query(np.array([x['xy'] for x in houses], dtype=float))
    hnode = main_ids[hi]
    out = [dict(si=x['si'], hi=x['hi'], house=x['house'], walks={}, **({'from': x['from']} if x.get('from') else {})) for x in houses]
    for slug, num, ex, ey in exits:
        d, i = tree.query((ex, ey))
        dist = dijkstra(graph, directed=False, indices=int(main_ids[i]))
        for k, x in enumerate(houses):
            if slug in x['slugs']:
                out[k]['walks'].setdefault(slug, {})[num] = round(float(dist[hnode[k]] + hd[k] + d))
    json.dump(out, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False)
    print('будинків:', len(out))


if __name__ == '__main__':
    main(*sys.argv[1:])
