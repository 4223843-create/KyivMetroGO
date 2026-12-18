"""Справжні пішохідні відстані «зупинка наземного транспорту ↔ вихід метро» для public/ground-stops.json.

Пішохідна мережа — OSM, та сама, що й для адрес (walkable() з build-addresses.py).
Для кожної зупинки — 3 найближчі за пішохідним маршрутом станції (найближчий вихід
кожної), замість прямої × 1,3. Зупинки й маршрути не змінюються.

    python scripts/ground-walks.py kyiv.osm.pbf public/stations.json public/ground-stops.json <версія>

Друкує порівняння з попередніми (оцінними) відстанями.
"""
import importlib.util
import json
import math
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

NEAR_M = 3000        # станції далі за це пішки не показуємо (як у build-ground-stops.py)
STRAIGHT_K = 1.3     # запасна оцінка, якщо мережа не довела
CHUNK = 40           # виходів за один прохід Дейкстри (пам'ять: CHUNK × вузли)


def open_exits(stations_path):
    data = json.load(open(stations_path, encoding='utf-8-sig'))
    out = []
    for s in data['stations']:
        for g in (s.get('exits_catalog') or {}).values():
            if g.get('vestibule_closed'):
                continue
            for e in g.get('exit_numbers') or []:
                if e.get('coordinates'):
                    out.append((s['slug'], str(e['num']), xy(*e['coordinates'])))
    return out


def main(pbf, stations_path, stops_path, version):
    gs = json.load(open(stops_path, encoding='utf-8'))
    exits = open_exits(stations_path)

    h = ba.Collector()
    h.apply_file(pbf, locations=True, idx='flex_mem')
    node_xy = np.array(h.node_xy)
    n = len(node_xy)
    g = coo_matrix((h.edges_w, (h.edges_u, h.edges_v)), shape=(n, n)).tocsr()
    _, labels = connected_components(g, directed=False)
    main_ids = np.flatnonzero(labels == np.bincount(labels).argmax())
    tree = cKDTree(node_xy[main_ids])
    print(f'граф: {n} вузлів, головна мережа {len(main_ids)}; виходів {len(exits)}; зупинок {len(gs["stops"])}')

    stop_pts = np.array([xy(s[1], s[2]) for s in gs['stops']])
    ex_pts = np.array([p for _, _, p in exits])
    s_snap, s_i = tree.query(stop_pts)
    e_snap, e_i = tree.query(ex_pts)
    s_node, e_node = main_ids[s_i], main_ids[e_i]

    # walk[e, s] — пішки від виходу e до зупинки s (з прив'язкою обох до мережі)
    walk = np.full((len(exits), len(stop_pts)), np.inf)
    for a in range(0, len(exits), CHUNK):
        d = dijkstra(g, directed=False, indices=e_node[a:a + CHUNK], limit=NEAR_M + 500)
        walk[a:a + CHUNK] = d[:, s_node] + e_snap[a:a + CHUNK, None] + s_snap[None, :]
    straight = np.hypot(ex_pts[:, None, 0] - stop_pts[None, :, 0], ex_pts[:, None, 1] - stop_pts[None, :, 1])
    # Мережа не довела (відірвана ділянка, кривий OSM) — лишаємо оцінку
    fallback = ~np.isfinite(walk)
    walk = np.where(fallback, straight * STRAIGHT_K, np.maximum(walk, straight))

    diffs, fb, changed = [], 0, 0
    for si, stop in enumerate(gs['stops']):
        old = {slug: m for slug, _, m in stop[3]}
        best = {}
        for ei, (slug, num, _) in enumerate(exits):
            m = walk[ei, si]
            if m <= NEAR_M and (slug not in best or m < best[slug][1]):
                best[slug] = (num, m, fallback[ei, si])
        near = sorted(best.items(), key=lambda kv: kv[1][1])[:3]
        new = [[slug, num, int(round(m / 10)) * 10] for slug, (num, m, _) in near]
        fb += sum(1 for _, (_, _, f) in near if f)
        for slug, num, m in new:
            if slug in old:
                diffs.append((m - old[slug], m, old[slug], stop[0], slug, num))
        if [x[0] for x in new] != [x[0] for x in stop[3]]:
            changed += 1
        stop[3] = new

    gs['version'] = int(version)
    gs['source'] = ('Зупинки й маршрути: © OpenStreetMap contributors (2026-12-03). '
                    'Відстані до метро — пішки по мережі OSM')
    json.dump(gs, open(stops_path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

    d = np.array([x[0] for x in diffs])
    print(f'\nпорівняно пар зупинка–станція: {len(d)}; запасна оцінка: {fb}; інший набір станцій: {changed} зупинок')
    print(f'пішки мінус (пряма×1,3), м: медіана {np.median(d):.0f}, середнє {d.mean():.0f}, '
          f'10% {np.percentile(d, 10):.0f}, 90% {np.percentile(d, 90):.0f}')
    near = [x for x in diffs if x[1] <= 1200]
    dn = np.array([x[0] for x in near])
    print(f'лише ≤1200 м пішки ({len(dn)}): медіана {np.median(dn):.0f}, середнє {dn.mean():.0f}, '
          f'частка довших {np.mean(dn > 0):.0%}')
    print('\nнайбільше довше:')
    for x in sorted(diffs, reverse=True)[:15]:
        print(f'  +{x[0]:5.0f} м  {x[3]} → {x[4]} вих.{x[5]}: {x[2]} → {x[1]}')
    print('найбільше коротше:')
    for x in sorted(diffs)[:10]:
        print(f'  {x[0]:6.0f} м  {x[3]} → {x[4]} вих.{x[5]}: {x[2]} → {x[1]}')


if __name__ == '__main__':
    main(*sys.argv[1:5])
