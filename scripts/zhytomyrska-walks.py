#!/usr/bin/env python3
"""Разове дослідження (Linka 2026-12-22): справжня піша відстань від будинків,
для яких addresses.json веде до закритих виходів 6, 7 Житомирської, до відкритих
виходів станції — і порівняння з оцінкою застосунку (закритий вихід + пряма ×1,3).

  python scripts/zhytomyrska-walks.py kyiv.osm.pbf public/stations.json \
      research/zhytomyrska-houses.json research/zhytomyrska-walks.json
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
SLUG = 'R.Zhytomyrska'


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

    st = next(s for s in json.load(open(stations_path, encoding='utf-8'))['stations'] if s['slug'] == SLUG)
    exits = {}
    for g in (st.get('exits_catalog') or {}).values():
        closed = bool(g.get('vestibule_closed') or g.get('hidden'))
        for e in g.get('exit_numbers') or []:
            c = e.get('coordinates')
            num = str(e.get('num'))
            if c and num not in exits:
                exits[num] = (ba.xy(c[0], c[1]), closed or bool(e.get('temporarily_closed')))
    print('виходи:', {k: ('закритий' if v[1] else 'відкритий') for k, v in exits.items()})

    houses = [x for x in json.load(open(houses_path, encoding='utf-8')) if x['xy']]
    hd, hi = tree.query(np.array([x['xy'] for x in houses], dtype=float))
    hnode = main_ids[hi]
    per_exit = {}
    for num, (p, _) in exits.items():
        d, i = tree.query(p)
        dist = dijkstra(graph, directed=False, indices=int(main_ids[i]))
        per_exit[num] = dist[hnode] + hd + d
    out = []
    for k, x in enumerate(houses):
        walks = {num: float(per_exit[num][k]) for num in exits}
        open_ = {num: m for num, m in walks.items() if not exits[num][1]}
        best = min(open_, key=open_.get)
        out.append({**x, 'real_closed_m': round(walks[x['closed']]), 'real_exit': best,
                    'real_m': round(open_[best]), 'all_m': {k2: round(v) for k2, v in walks.items()}})
    json.dump(out, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    p1 = [o for o in out if o['pos'] == 1]
    diff = np.array([o['est_m'] - o['real_m'] for o in p1])
    print(f'будинків з координатами: {len(out)}, з них закритий вихід найближчий: {len(p1)}')
    if len(p1):
        print(f'оцінка − реальна: медіана {np.median(diff):.0f} м, мін {diff.min():.0f}, макс {diff.max():.0f}')


if __name__ == '__main__':
    main(*sys.argv[1:])
