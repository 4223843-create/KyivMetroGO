"""Інтервали наземного транспорту з GTFS Києва (відкриті дані, CC BY 4.0) для public/ground-stops.json.

Для кожного маршруту [вид, номер] із ground-stops.json — медіанний інтервал (хв) між
відправленнями з першої зупинки рейсу в будні у години пік (7–10, 17–20), удень (10–17),
увечері (20–23) і у вихідні вдень (9–20). Немає даних → маршрут лишається з «0–10 хв».

    python scripts/ground-intervals.py gtfs.zip public/ground-stops.json [--write]
"""
import csv
import io
import json
import re
import statistics
import sys
import zipfile
from collections import defaultdict
from datetime import date, timedelta

# route_type GTFS → наш вид (800 / 11 — тролейбус, 0 — трамвай, 3 — автобус)
KIND = {'0': 'tram', '900': 'tram', '11': 'trolley', '800': 'trolley', '3': 'bus', '700': 'bus', '715': 'minibus'}
PERIODS = {'peak': [(7, 10), (17, 20)], 'day': [(10, 17)], 'eve': [(20, 23)], 'wkend': [(9, 20)]}


def rows(z, name):
    if name not in z.namelist():
        return []
    return list(csv.DictReader(io.TextIOWrapper(z.open(name), encoding='utf-8-sig')))


def sec(t):
    h, m, s = (int(x) for x in t.split(':'))
    return h * 3600 + m * 60 + s


LAT2CYR = str.maketrans('ABCEHKMOPTX', 'АВСЕНКМОРТХ')


def norm_ref(r):
    r = re.sub(r'\s+', '', str(r or '')).upper().translate(LAT2CYR)
    return re.sub(r'^(МТ|ТР)', '', r)


def main(gtfs, stops_path, write=False):
    z = zipfile.ZipFile(gtfs)
    print('файли:', ', '.join(z.namelist()))
    for f in ('agency.txt', 'feed_info.txt'):
        for r in rows(z, f)[:3]:
            print(f, r)
    routes = {r['route_id']: r for r in rows(z, 'routes.txt')}
    print('маршрутів у GTFS:', len(routes), 'типи:', dict(sorted(
        {t: sum(1 for r in routes.values() if r['route_type'] == t) for t in {r['route_type'] for r in routes.values()}}.items())))

    # Сервіси: будній і вихідний день найближчого тижня
    cal = rows(z, 'calendar.txt')
    cdates = rows(z, 'calendar_dates.txt')
    today = date.today()
    wd = next(today + timedelta(d) for d in range(7) if (today + timedelta(d)).weekday() == 2)   # середа
    we = next(today + timedelta(d) for d in range(7) if (today + timedelta(d)).weekday() == 5)   # субота

    def active(d):
        ds, day = d.strftime('%Y%m%d'), ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'][d.weekday()]
        on = {c['service_id'] for c in cal if c[day] == '1' and c['start_date'] <= ds <= c['end_date']}
        for c in cdates:
            if c['date'] == ds:
                (on.add if c['exception_type'] == '1' else on.discard)(c['service_id'])
        return on
    svc = {'wd': active(wd), 'we': active(we)}
    if cal:
        print('calendar:', min(c['start_date'] for c in cal), '…', max(c['end_date'] for c in cal))
    print('сервісів середа/субота:', len(svc['wd']), len(svc['we']))

    trips = {t['trip_id']: t for t in rows(z, 'trips.txt')}
    freqs = rows(z, 'frequencies.txt')
    print('рейсів:', len(trips), 'frequencies:', len(freqs))

    # Перше відправлення кожного рейсу
    first = {}
    with z.open('stop_times.txt') as fh:
        for r in csv.DictReader(io.TextIOWrapper(fh, encoding='utf-8-sig')):
            seqn = int(r['stop_sequence'])
            t = r.get('departure_time') or r.get('arrival_time')
            if not t:
                continue
            cur = first.get(r['trip_id'])
            if cur is None or seqn < cur[0]:
                first[r['trip_id']] = (seqn, sec(t))

    # (вид, номер, напрямок, день) → відправлення
    deps = defaultdict(list)
    for tid, (_, t) in first.items():
        tr = trips.get(tid)
        if not tr:
            continue
        rt = routes.get(tr['route_id'])
        kind = KIND.get(rt and rt['route_type'])
        if not kind:
            continue
        key = (kind, norm_ref(rt['route_short_name']))
        # «42тр» / «14т» — автобус на заміну тролейбуса / трамвая на тій самій трасі: той самий маршрут
        m = re.fullmatch(r'(\d+[А-ЯA-Z]?)(ТР|Т)', key[1])
        if kind == 'bus' and m:
            key = ('trolley' if m.group(2) == 'ТР' else 'tram', m.group(1))
        for day in ('wd', 'we'):
            if tr['service_id'] in svc[day]:
                deps[(key, tr.get('direction_id', ''), day)].append(t)

    def headway(ts, spans):
        ts = sorted(set(ts))
        gaps = [b - a for a, b in zip(ts, ts[1:]) if any(h0 * 3600 <= a < h1 * 3600 for h0, h1 in spans)]
        return round(statistics.median(gaps) / 60) if len(gaps) >= 2 else None

    out = {}
    for ((kind, ref), dirn, day) in list(deps):
        if day != 'wd':
            continue
        ts_wd = deps[((kind, ref), dirn, 'wd')]
        ts_we = deps.get(((kind, ref), dirn, 'we'), [])
        vals = [headway(ts_wd, PERIODS['peak']), headway(ts_wd, PERIODS['day']),
                headway(ts_wd, PERIODS['eve']), headway(ts_we, PERIODS['wkend'])]
        k = f'{kind}|{ref}'
        # Два напрямки — беремо гірший (більший) інтервал, щоб не обіцяти зайвого
        prev = out.get(k)
        out[k] = vals if not prev else [max(a, b) if a and b else a or b for a, b in zip(prev, vals)]

    gs = json.load(open(stops_path, encoding='utf-8'))
    # Ключ — вид і номер так, як вони записані в ground-stops.json (OSM)
    hit = {}
    for k, r, _, _ in gs['routes']:
        # Маршрутки — приватні перевізники, у GTFS Київпастрансу їх немає
        v = out.get(f'{k}|{norm_ref(r)}')
        if v and any(v):
            hit[f'{k}|{r}'] = v
    ours = {f'{k}|{r}' for k, r, _, _ in gs['routes']}
    used = {f'{k}|{norm_ref(r)}' for k, r, _, _ in gs['routes']}
    print('є в GTFS, нема в нас:', ' '.join(sorted(k for k in out if k not in used)))
    print(f'\nмаршрутів у нас: {len(ours)}; з інтервалом із GTFS: {len(hit)}')
    by_kind = defaultdict(lambda: [0, 0])
    for k in ours:
        by_kind[k.split('|')[0]][0] += 1
        by_kind[k.split('|')[0]][1] += k in hit
    print('за видами (усього, з інтервалом):', dict(by_kind))
    print('немає в GTFS:', ' '.join(sorted(k for k in ours if k not in hit))[:1500])
    print('\nпік / день / вечір / вихідні, хв:')
    for k in sorted(hit, key=lambda k: (k.split('|')[0], int(re.sub(r'\D', '', k.split('|')[1]) or 0)))[:400]:
        print(f'  {k:16} {hit[k]}')
    prev = gs.get('intervals') or {}
    if write and len(hit) < len(prev) * 0.5:
        # Порожній чи урізаний розклад GTFS не має стерти наявні інтервали
        print(f'::warning::інтервалів лише {len(hit)} проти {len(prev)} — лишаю попередні')
        write = False
    if write:
        gs['intervals'] = hit
        json.dump(gs, open(stops_path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        print('записано в', stops_path)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], '--write' in sys.argv)
