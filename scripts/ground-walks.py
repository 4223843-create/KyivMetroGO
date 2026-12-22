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

NEAR_M = 3000        # станції далі за це пішки не показуємо
STRAIGHT_K = 1.3     # запасна оцінка, якщо мережа не довела
SNAP_K = 6           # скільки найближчих вузлів мережі
SNAP_MAX_M = 150     # не далі за це (найближчий — завжди)
CHUNK = 40           # виходів за один прохід Дейкстри (пам'ять: CHUNK × вузли)


def open_exits(stations_path):
    data = json.load(open(stations_path, encoding='utf-8-sig'))
    out = []
    for s in data['stations']:
        for g in (s.get('exits_catalog') or {}).values():
            # Закритий чи прихований вестибюль, закритий вихід — пішки туди не ведемо
            if g.get('vestibule_closed') or g.get('hidden'):
                continue
            for e in g.get('exit_numbers') or []:
                if e.get('coordinates') and not e.get('temporarily_closed'):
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

    # Зупинку й вихід підключаємо до кількох найближчих вузлів мережі (віртуальний вузол),
    # а не до одного: найближчий буває за парканом чи на відірваному тротуарі.
    def attach(pts, base):
        d, i = tree.query(pts, k=SNAP_K)
        u, v, w = [], [], []
        for row, (dd, ii) in enumerate(zip(d, i)):
            ok = dd <= SNAP_MAX_M
            ok[0] = True
            for dist_, idx in zip(dd[ok], ii[ok]):
                u.append(base + row)
                v.append(main_ids[idx])
                w.append(max(dist_, 0.1))
        return u, v, w
    su, sv, sw = attach(stop_pts, n)
    eu, ev, ew = attach(ex_pts, n + len(stop_pts))
    N = n + len(stop_pts) + len(ex_pts)
    g = coo_matrix((np.concatenate([g.tocoo().data, sw, ew]),
                    (np.concatenate([g.tocoo().row, su, eu]), np.concatenate([g.tocoo().col, sv, ev]))),
                   shape=(N, N)).tocsr()
    s_node = np.arange(n, n + len(stop_pts))
    e_node = np.arange(n + len(stop_pts), N)

    # walk[e, s] — пішки від виходу e до зупинки s
    walk = np.full((len(exits), len(stop_pts)), np.inf)
    for a in range(0, len(exits), CHUNK):
        d = dijkstra(g, directed=False, indices=e_node[a:a + CHUNK], limit=NEAR_M + 500)
        walk[a:a + CHUNK] = d[:, s_node]
    straight = np.hypot(ex_pts[:, None, 0] - stop_pts[None, :, 0], ex_pts[:, None, 1] - stop_pts[None, :, 1])
    # Мережа не довела (відірвана ділянка, кривий OSM) — лишаємо оцінку
    fallback = ~np.isfinite(walk)
    walk = np.where(fallback, straight * STRAIGHT_K, np.maximum(walk, straight))

    diffs, fb, changed, odd = [], 0, 0, []
    for si, stop in enumerate(gs['stops']):
        best, old = {}, {}
        for ei, (slug, num, _) in enumerate(exits):
            m = walk[ei, si]
            o = straight[ei, si] * STRAIGHT_K
            if slug not in old or o < old[slug]:
                old[slug] = o
            if m <= NEAR_M and (slug not in best or m < best[slug][1]):
                best[slug] = (num, m, fallback[ei, si], straight[ei, si])
        near = sorted(best.items(), key=lambda kv: kv[1][1])[:3]
        old3 = [k for k, _ in sorted(old.items(), key=lambda kv: kv[1])[:3] if old[k] <= NEAR_M]
        fb += sum(1 for _, (_, _, f, _) in near if f)
        for slug, (num, m, _, st) in near:
            diffs.append((m - old[slug], round(m), round(old[slug]), stop[0], slug, num))
            if st < 600 and m > 3 * st:
                odd.append((round(m), round(st), stop[0], slug, num))
        if [k for k, _ in near] != old3:
            changed += 1
        stop[3] = [[slug, num, int(round(m / 10)) * 10] for slug, (num, m, _, _) in near]

    gs['version'] = int(version)
    gs['source'] = ('Зупинки й маршрути: міський ГІС Києва (gis.kyivcity.gov.ua); '
                    'маршрутки й приміські автобуси, відстані пішки до метро: © OpenStreetMap contributors')
    json.dump(gs, open(stops_path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

    d = np.array([x[0] for x in diffs])
    print(f'\nпорівняно пар зупинка–станція: {len(d)}; запасна оцінка: {fb}; інші 3 найближчі станції: {changed} зупинок')
    print(f'пішки мінус (пряма×1,3), м: медіана {np.median(d):.0f}, середнє {d.mean():.0f}, '
          f'10% {np.percentile(d, 10):.0f}, 90% {np.percentile(d, 90):.0f}')
    near = [x for x in diffs if x[1] <= 1200]
    dn = np.array([x[0] for x in near])
    print(f'лише ≤1200 м пішки ({len(dn)}): медіана {np.median(dn):.0f}, середнє {dn.mean():.0f}, '
          f'частка довших {np.mean(dn > 0):.0%}')
    print('\nнайбільше довше:')
    for x in sorted(diffs, reverse=True)[:15]:
        print(f'  +{x[0]:5.0f} м  {x[3]} → {x[4]} вих.{x[5]}: {x[2]} → {x[1]}')
    print(f'підозрілі (пішки > 3× прямої, пряма < 600 м): {len(odd)}')
    for x in sorted(odd, reverse=True)[:25]:
        print(f'  {x[0]} м пішки, пряма {x[1]} м  {x[2]} → {x[3]} вих.{x[4]}')
    print('найбільше коротше:')
    for x in sorted(diffs)[:10]:
        print(f'  {x[0]:6.0f} м  {x[3]} → {x[4]} вих.{x[5]}: {x[2]} → {x[1]}')


if __name__ == '__main__':
    main(*sys.argv[1:5])
