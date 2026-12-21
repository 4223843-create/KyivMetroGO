"""Звіт: маршрути комунального транспорту з OSM (public/ground-stops.json, картки станцій)
проти офіційного розкладу Київпастрансу (GTFS). Лише друкує Markdown, нічого не змінює.

    python scripts/gtfs-vs-osm.py gtfs.zip public/ground-stops.json public/stations.json > report.md
"""
import csv
import io
import json
import math
import re
import sys
import zipfile
from collections import defaultdict

KIND = {'0': 'tram', '11': 'trolley', '3': 'bus'}
KIND_UA = {'tram': 'трамвай', 'trolley': 'тролейбус', 'bus': 'автобус'}
LAT2CYR = str.maketrans('ABCEHKMOPTX', 'АВСЕНКМОРТХ')
NEAR_POINT_M = 500     # контрольна зупинка КП далі за це від маршруту OSM — маршрут іде інакше
CARD_NEAR_M = 150      # маршрут КП проходить біля виходу метро


def norm(r):
    r = re.sub(r'\s+', '', str(r or '')).upper().translate(LAT2CYR)
    return re.sub(r'^(МТ|ТР)', '', r)


def m(a, b):
    """Відстань, м: a, b = (lat, lon)."""
    return math.hypot((a[1] - b[1]) * 111320 * math.cos(math.radians(50.45)), (a[0] - b[0]) * 110540)


def seg_dist(p, a, b):
    kx = 111320 * math.cos(math.radians(50.45))
    px, py = p[1] * kx, p[0] * 110540
    ax, ay, bx, by = a[1] * kx, a[0] * 110540, b[1] * kx, b[0] * 110540
    dx, dy = bx - ax, by - ay
    t = 0 if dx == dy == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def line_dist(p, pts):
    if len(pts) == 1:
        return m(p, pts[0])
    return min(seg_dist(p, a, b) for a, b in zip(pts, pts[1:]))


def main(gtfs, gs_path, st_path):
    z = zipfile.ZipFile(gtfs)
    R = lambda f: list(csv.DictReader(io.TextIOWrapper(z.open(f + '.txt'), encoding='utf-8-sig')))
    feed = R('feed_info')[0]
    routes = {r['route_id']: r for r in R('routes')}
    stops = {s['stop_id']: (s['stop_name'], (float(s['stop_lat']), float(s['stop_lon']))) for s in R('stops')}
    trips = {t['trip_id']: t for t in R('trips')}
    shapes = defaultdict(list)
    for r in R('shapes'):
        shapes[r['shape_id']].append((int(r['shape_pt_sequence']), (float(r['shape_pt_lat']), float(r['shape_pt_lon']))))
    kpt = defaultdict(lambda: {'names': set(), 'stops': set(), 'shapes': set(), 'trips': 0})
    for r in R('stop_times'):
        t = trips[r['trip_id']]
        rt = routes[t['route_id']]
        kind = KIND.get(rt['route_type'])
        if not kind:
            continue
        k = (kind, norm(rt['route_short_name']))
        e = kpt[k]
        e['names'].add(rt['route_long_name'] or '')
        e['stops'].add(r['stop_id'])
        e['shapes'].add(t['shape_id'])
        e['ref'] = rt['route_short_name']
    for t in trips.values():
        rt = routes[t['route_id']]
        kind = KIND.get(rt['route_type'])
        if kind:
            kpt[(kind, norm(rt['route_short_name']))]['trips'] += 1

    idle = defaultdict(set)          # маршрут є в routes.txt, але рейсів у розкладі немає
    for rt in routes.values():
        kind = KIND.get(rt['route_type'])
        k = (kind, norm(rt['route_short_name']))
        if kind and k not in kpt:
            idle[k].add(rt['route_long_name'] or '')
    gs = json.load(open(gs_path, encoding='utf-8'))
    gstops = gs['stops']
    osm = defaultdict(list)          # (kind, norm ref) → [(ref, to, [(lat, lon)…])]
    for kind, ref, to, seq in gs['routes']:
        if kind in KIND_UA:
            osm[(kind, norm(ref))].append((ref, to, [(gstops[i][2], gstops[i][1]) for i in seq]))

    out = print
    out(f'# OSM проти розкладу Київпастрансу\n')
    out(f'GTFS Київпастрансу, версія {feed.get("feed_version")}. OSM — дані зупинок і маршрутів від 2026-12-03.\n')
    sort = lambda k: (k[0], int(re.sub(r'\D', '', k[1]) or 0), k[1])

    missing = sorted((k for k in kpt if k not in osm), key=sort)
    extra = sorted((k for k in osm if k not in kpt), key=sort)
    both = sorted((k for k in kpt if k in osm), key=sort)
    out(f'## Підсумок\n')
    out(f'- маршрутів КП у розкладі: {len(kpt)}; у нас з OSM (трамвай, тролейбус, автобус): {len(osm)}')
    out(f'- є в обох: {len(both)}')
    out(f'- є в розкладі КП, немає в OSM: {len(missing)}')
    out(f'- є в OSM, немає в розкладі КП: {len(extra)} (приватні перевізники, приміські, скасовані або перейменовані)\n')

    out('## Є в розкладі КП, немає в наших даних\n')
    for k in missing:
        e = kpt[k]
        out(f'- {KIND_UA[k[0]]} **{e["ref"]}** — {"; ".join(sorted(n for n in e["names"] if n)) or "без назви"}')
    out('\n## Є в наших даних (OSM), немає в розкладі КП\n')
    for k in extra:
        v = osm[k]
        note = ' — *у довіднику КП є, але рейсів зараз немає*' if k in idle else ''
        out(f'- {KIND_UA[k[0]]} **{v[0][0]}** — до: {"; ".join(sorted({to for _, to, _ in v if to}))}{note}')

    out('\n## Маршрути, що в OSM ідуть інакше\n')
    out(f'Контрольна зупинка КП далі ніж {NEAR_POINT_M} м від усіх варіантів маршруту OSM.\n')
    n_bad = 0
    for k in both:
        e = kpt[k]
        lines = [pts for _, _, pts in osm[k]]
        far = []
        for sid in e['stops']:
            name, p = stops[sid]
            if re.search(r'депо|ТРЕД|обід', name, re.I):
                continue        # службові рейси в депо
            d = min(line_dist(p, pts) for pts in lines)
            if d > NEAR_POINT_M:
                far.append((d, name))
        if far:
            n_bad += 1
            tos = '; '.join(sorted({to for _, to, _ in osm[k] if to}))
            out(f'- {KIND_UA[k[0]]} **{e["ref"]}** (КП: {"; ".join(sorted(n for n in e["names"] if n))}; OSM до: {tos}): '
                + ', '.join(f'«{n}» {d / 1000:.1f} км' for d, n in sorted(far, reverse=True)[:4]))
    out(f'\nРазом: {n_bad} з {len(both)}.\n')

    # Картки станцій
    st = json.load(open(st_path, encoding='utf-8-sig'))
    shape_pts = {sid: [p for _, p in sorted(v)] for sid, v in shapes.items()}
    out('## Картки станцій\n')
    out('Маршрути КП (трамвай, тролейбус, автобус) у блоках зупинок картки, яких немає в розкладі КП, '
        f'і маршрути КП, що за розкладом проходять до {CARD_NEAR_M} м від зупинки картки, але їх у картці немає. '
        'Друге — орієнтовно (форма маршруту в розкладі неточна).\n')
    for s in st['stations']:
        lines = []
        coords = {}
        for g in (s.get('exits_catalog') or {}).values():
            for e in g.get('exit_numbers') or []:
                if e.get('coordinates'):
                    coords[str(e['num'])] = (e['coordinates'][1], e['coordinates'][0])
        card = defaultdict(set)
        for blk in (s.get('connections') or {}).get('stops') or []:
            for kind, refs in (blk.get('routes') or {}).items():
                if kind in KIND_UA:
                    for r in refs:
                        card[kind].add(r)
        gone = [f'{KIND_UA[k]} {r}' for k in card for r in sorted(card[k]) if (k, norm(r)) not in kpt]
        if gone:
            lines.append('немає в розкладі КП: ' + ', '.join(gone))
        if card and coords:
            near = []
            have = {(k, norm(r)) for k in card for r in card[k]}
            for k, e in kpt.items():
                pts_list = [shape_pts[sh] for sh in e['shapes'] if len(shape_pts.get(sh, [])) >= 2]
                pts_list += [[stops[sid][1]] for sid in e['stops']]
                d = min(line_dist(p, pts) for p in coords.values() for pts in pts_list)
                if d <= CARD_NEAR_M and k not in have:
                    near.append(f'{KIND_UA[k[0]]} {e["ref"]}')
            if near:
                lines.append('у картці немає, хоча проходить поруч: ' + ', '.join(sorted(near)))
        if lines:
            out(f'- **{s["name"]}**: ' + '; '.join(lines))


if __name__ == '__main__':
    main(*sys.argv[1:4])
