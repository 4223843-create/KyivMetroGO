"""Розклад наземного транспорту з GTFS Києва (відкриті дані, CC BY 4.0) для public/ground-stops.json:

  intervals["вид|номер"] = [пік, день, вечір, вихідні] — медіанний інтервал (хв) між рейсами в будні
    у години пік (7–10, 17–20), удень (10–17), увечері (20–23) і у вихідні вдень (9–20). Два
    напрямки — гірший із двох, щоб не обіцяти зайвого;
  hours["вид|номер|кінцева"] = [рейс, будні, вихідні] — коли маршрут їздить у цьому напрямку:
    рейс — скільки хвилин він триває від першої до останньої зупинки; будні й вихідні —
    [перший, останній] рейс з першої зупинки, хвилини від півночі (00:21 — це 1461, ще той
    самий день). Довга перерва вдень (маршрут лише в години пік) — ще одна пара меж. Вихідні
    такі самі, як будні, — не пишемо; [] — цими днями маршрут не їздить.
  deps["вид|номер|кінцева"] = [будні, вихідні] — відправлення кожного рейсу з першої зупинки
    (Linka 2026-12-26: «там ми знаємо час відправки»): хвилини від півночі, перше — як є, далі —
    різниця з попереднім (коротше). Вихідні такі самі — не пишемо.

Маршруту немає в сьогоднішньому GTFS — лишаються його попередні значення.

    python scripts/ground-intervals.py gtfs.zip public/ground-stops.json [--write]
"""
import csv
import io
import json
import math
import re
import statistics
import sys
import zipfile
from collections import defaultdict
from datetime import date, timedelta

# route_type GTFS → наш вид (800 / 11 — тролейбус, 0 — трамвай, 3 — автобус)
KIND = {'0': 'tram', '900': 'tram', '11': 'trolley', '800': 'trolley', '3': 'bus', '700': 'bus', '715': 'minibus'}
PERIODS = {'peak': [(7, 10), (17, 20)], 'day': [(10, 17)], 'eve': [(20, 23)], 'wkend': [(9, 20)]}

END_M = 700              # кінцева рейсу й кінцева нашого напрямку — те саме місце
END_MAX_M = 1500         # трохи інша кінцева (розворот, тимчасова зупинка)
PART = 0.5               # рейс проїжджає щонайменше половину маршруту — теж рахуємо для інтервалу
SAME_MIN = 3             # продовження рейсу після перерви водія — той самий рейс
GAP_MIN = 150            # довша перерва (і втричі довша за інтервал) — маршрут у цей час не їздить
FEW_TRIPS = 4            # стільки рейсів на день — кожен окремо, інтервалу немає
DAY_START_H = 3          # рейси до 03:00 — ще попереднього дня

KX, KY = 111320 * math.cos(math.radians(50.45)), 110540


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


def dist(a, b):
    return math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY)


def hhmm(m):
    return f'{m // 60 % 24:02d}:{m % 60:02d}'


def read_trips(z):
    """(вид, номер) → рейси [день 'wd' | 'we', [(id зупинки, точка, хвилини), …]]."""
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
    # Тимчасовий розклад, що закінчується раніше: беремо його, якщо іншого в маршруту немає
    any_day = {'wd': {c['service_id'] for c in cal if c['wednesday'] == '1'},
               'we': {c['service_id'] for c in cal if c['saturday'] == '1'}}
    if cal:
        print('calendar:', min(c['start_date'] for c in cal), '…', max(c['end_date'] for c in cal))
    print('сервісів середа/субота:', len(svc['wd']), len(svc['we']))

    points = {s['stop_id']: (float(s['stop_lon']), float(s['stop_lat'])) for s in rows(z, 'stops.txt')}
    trips = {t['trip_id']: t for t in rows(z, 'trips.txt')}
    print('рейсів:', len(trips), 'frequencies:', len(rows(z, 'frequencies.txt')))
    times = defaultdict(list)
    with z.open('stop_times.txt') as fh:
        for r in csv.DictReader(io.TextIOWrapper(fh, encoding='utf-8-sig')):
            t = r.get('departure_time') or r.get('arrival_time')
            if t and r['stop_id'] in points:
                times[r['trip_id']].append((int(r['stop_sequence']), r['stop_id'], sec(t) / 60))

    out, spare = defaultdict(list), defaultdict(list)
    for tid, tt in times.items():
        tr = trips.get(tid)
        rt = tr and routes.get(tr['route_id'])
        kind = KIND.get(rt and rt['route_type'])
        if not kind or len(tt) < 2:
            continue
        ref = norm_ref(rt['route_short_name'])
        # Рейс через північ: у GTFS години знову з нуля
        night_h = 12 if ref.endswith('Н') else DAY_START_H
        path, prev = [], None
        for _, sid, t in sorted(tt):
            if prev is None and t < night_h * 60 or prev is not None and t < prev - 1:
                t += 1440
            prev = t
            path.append((sid, points[sid], t))
        for day in ('wd', 'we'):
            if tr['service_id'] in svc[day]:
                out[(kind, ref)].append((day, path))
            elif tr['service_id'] in any_day[day]:
                spare[(kind, ref)].append((day, path))
    for key, v in spare.items():
        have = {day for day, _ in out[key]}
        out[key] += [x for x in v if x[0] not in have]
    return out


def route_trips(trips, kind, ref):
    """Рейси маршруту. Для трамваїв і тролейбусів у GTFS є ще й запасний розклад автобусів на
    заміну («14т», «42тр»): він діє замість свого, тож беремо його, лише якщо свого немає."""
    ref = norm_ref(ref)
    own = trips.get((kind, ref))
    if own:
        return own
    return trips.get(('bus', ref + {'tram': 'Т', 'trolley': 'ТР'}.get(kind, '?')), [])


def direction(trips, first, last):
    """Рейси нашого напрямку (від точки first до last): день → {'full': …, 'all': …}, хвилини
    відправлення з першої зупинки. all — ще й рейси частиною маршруту. None — таких рейсів немає."""
    by_path = defaultdict(list)
    for day, path in trips:
        by_path[tuple(p[0] for p in path)].append((day, path))
    ends = {ids: (dist(v[0][1][0][1], first), dist(v[0][1][-1][1], last)) for ids, v in by_path.items()}
    full = [ids for ids, (a, b) in ends.items() if a <= END_M and b <= END_M]
    if not full:
        # Інша кінцева неподалік, але не той самий маршрут назад
        near = [ids for ids, (a, b) in ends.items() if a <= END_MAX_M and b <= END_MAX_M
                and a + b < (dist(by_path[ids][0][1][0][1], last) + dist(by_path[ids][0][1][-1][1], first)) / 2]
        full = [min(near, key=lambda ids: sum(ends[ids]))] if near else []
    if not full:
        return None
    # Скільки хвилин від першої зупинки до кожної контрольної точки
    offs, durs = defaultdict(list), []
    for ids in full:
        for _, path in by_path[ids]:
            durs.append(path[-1][2] - path[0][2])
            for sid, _, t in path:
                offs[sid].append(t - path[0][2])
    off = {sid: statistics.median(v) for sid, v in offs.items()}
    whole = max(statistics.median(durs), 1)

    res = {}
    for day in ('wd', 'we'):
        starts = [(path[0][2], path[-1][2] - path[0][2]) for ids in full for d, path in by_path[ids] if d == day]
        parts = []
        for ids, v in by_path.items():
            if ids in full:
                continue
            known = [i for i, sid in enumerate(ids) if sid in off]
            if len(known) < 2:
                continue
            a, b = known[0], known[-1]
            if off[ids[b]] - off[ids[a]] < whole * PART:
                continue
            parts += [path[a][2] - off[ids[a]] for d, path in v if d == day]
        starts.sort()
        deps = [t for t, _ in starts]
        extra = sorted(t for t in parts if not any(abs(t - x) <= SAME_MIN for x in deps))
        extra = [t for i, t in enumerate(extra) if not i or t - extra[i - 1] > 1]
        res[day] = {'full': starts, 'all': sorted(deps + extra)}
    return res


def headway(ts, spans, night=False):
    gaps = [b - a for a, b in zip(ts, ts[1:]) if b > a and (night or any(h0 * 60 <= a < h1 * 60 for h0, h1 in spans))]
    return max(1, round(statistics.median(gaps))) if len(gaps) >= 2 else None


def windows(day):
    """Межі руху за день: [перший, останній] і ще пара після кожної довгої перерви."""
    if not day['full']:
        return []
    first, last = day['full'][0][0], day['full'][-1][0]
    ts = sorted({round(t) for t in day['all'] if first <= t <= last})
    if len(ts) <= FEW_TRIPS:
        return [t for t in ts for _ in range(2)]
    gap = max(GAP_MIN, 3 * statistics.median(b - a for a, b in zip(ts, ts[1:])))
    out = [ts[0]]
    for a, b in zip(ts, ts[1:]):
        if b - a >= gap:
            out += [a, b]
    return out + [ts[-1]]


def departures(day):
    """Відправлення рейсів з першої зупинки за день: перше — хвилини від півночі, далі різниці."""
    ts = sorted({round(t) for t, _ in day['full']})
    return ts[:1] + [b - a for a, b in zip(ts, ts[1:])]


def main(gtfs, stops_path, write=False):
    z = zipfile.ZipFile(gtfs)
    print('файли:', ', '.join(z.namelist()))
    for f in ('agency.txt', 'feed_info.txt'):
        for r in rows(z, f)[:3]:
            print(f, r)
    trips = read_trips(z)

    gs = json.load(open(stops_path, encoding='utf-8'))
    point = lambda i: tuple(gs['stops'][i][1:3])
    intervals, hours, deps, lost = {}, {}, {}, []
    for kind, ref, to, seq in gs['routes']:
        # Маршрутки — приватні перевізники, у GTFS Київпастрансу їх немає
        tt = [] if kind == 'minibus' else route_trips(trips, kind, ref)
        d = direction(tt, point(seq[0]), point(seq[-1])) if tt else None
        if not d or not (d['wd']['full'] or d['we']['full']):
            if tt:
                lost.append(f'{kind}|{ref}|{to}')
            continue
        # Ключ — вид і номер так, як вони записані в ground-stops.json
        night = norm_ref(ref).endswith('Н')
        vals = [headway(d['wd']['all'], PERIODS[p], night) for p in ('peak', 'day', 'eve')] + [headway(d['we']['all'], PERIODS['wkend'], night)]
        prev = intervals.get(f'{kind}|{ref}')
        if any(vals):
            intervals[f'{kind}|{ref}'] = vals if not prev else [max(a, b) if a and b else a or b for a, b in zip(prev, vals)]
        # Перший і останній рейс зазвичай швидші за денні: з коротшим часом ніхто не спізниться
        dur = min(x[1] for day in d.values() for x in (day['full'][:1] + day['full'][-1:]))
        wd, we = windows(d['wd']), windows(d['we'])
        hours[f'{kind}|{ref}|{to}'] = [max(1, round(dur)), wd] + ([we] if we != wd else [])
        dwd, dwe = departures(d['wd']), departures(d['we'])
        deps[f'{kind}|{ref}|{to}'] = [dwd] + ([dwe] if dwe != dwd else [])

    ours = {f'{r[0]}|{r[1]}' for r in gs['routes']}
    dirs = {f'{r[0]}|{r[1]}|{r[2]}' for r in gs['routes']}
    taken = {(k, norm_ref(r)) for k, r, _, _ in gs['routes']}
    spare = lambda k: k[0] == 'bus' and re.fullmatch(r'\d+[А-Я]?(ТР|Т)', k[1])
    print('є в GTFS, нема в нас:', ' '.join(sorted(f'{k}|{r}' for k, r in trips if (k, r) not in taken and not spare((k, r)))))
    print('кінцеві не збіглися:', '; '.join(lost) or '—')
    by_kind = defaultdict(lambda: [0, 0])
    for k in ours:
        by_kind[k.split('|')[0]][0] += 1
        by_kind[k.split('|')[0]][1] += k in intervals
    print(f'\nмаршрутів у нас: {len(ours)}; з інтервалом із GTFS: {len(intervals)}; напрямків {len(dirs)}, з годинами: {len(hours)}')
    print('за видами (усього, з інтервалом):', dict(by_kind))
    prev_iv, prev_h, prev_d = gs.get('intervals') or {}, gs.get('hours') or {}, gs.get('deps') or {}
    kept = sorted(k for k in prev_iv if k in ours and k not in intervals)
    print('немає в сьогоднішньому GTFS, лишаються попередні:', ' '.join(kept) or '—')
    print('без розкладу:', ' '.join(sorted(k for k in ours if k not in intervals and k not in prev_iv and not k.startswith('minibus')))[:1500])
    print('\nпік / день / вечір / вихідні, хв:')
    for k in sorted(intervals, key=lambda k: (k.split('|')[0], int(re.sub(r'\D', '', k.split('|')[1]) or 0)))[:400]:
        print(f'  {k:16} {intervals[k]}')
    span = lambda w: ', '.join(f'{hhmm(a)}–{hhmm(b)}' for a, b in zip(w[::2], w[1::2])) or 'не їздить'
    print('\nгодини (перший і останній рейс з першої зупинки):')
    for k in sorted(hours, key=lambda k: (k.split('|')[0], int(re.sub(r'\D', '', k.split('|')[1]) or 0), k)):
        h = hours[k]
        print(f'  {k}: {h[0]} хв, {span(h[1])}' + (f'; вихідні {span(h[2])}' if len(h) > 2 else ''))

    if write and len(intervals) < len(prev_iv) * 0.5:
        # Порожній чи урізаний розклад GTFS не має стерти наявні інтервали
        print(f'::warning::інтервалів лише {len(intervals)} проти {len(prev_iv)} — лишаю попередні')
        write = False
    if write:
        gs['intervals'] = {**{k: prev_iv[k] for k in kept}, **intervals}
        gs['hours'] = {**{k: v for k, v in prev_h.items() if k in dirs}, **hours}
        gs['deps'] = {**{k: v for k, v in prev_d.items() if k in dirs}, **deps}
        print('відправлень з першої зупинки:', sum(len(x) for v in deps.values() for x in v), 'у', len(deps), 'напрямках')
        json.dump(gs, open(stops_path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        print('записано в', stops_path)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], '--write' in sys.argv)
