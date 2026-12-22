"""Муніципальні маршрути Києва з міського ГІС → scripts/data/gis-route-stops.json.

Джерело (Linka, 2026-12-22: «як джерело їх походження вважаємо міську ГІС»):
gis.kyivcity.gov.ua, Transport/UrbanPassengerLandTransport — шар 0 (зупинки) і шари 1–3
(відрізки «зупинка → наступна зупинка» автобусів, тролейбусів і трамваїв, order_ — порядок).
Маршрутки (шар 4) поки не беремо: спершу муніципальний транспорт.

Відрізки з napryamok2 — «службові» (виїзд з депо, скорочений рейс), у маршрут не йдуть;
лише ними закриваємо розрив, якщо сусідні відрізки не стикуються.

Де ГІС помиляється — scripts/data/gis-fixes.json: точки, назви й зупинки маршрутів з
поясненням і доказами. Виняток, який уже не застосовується (місто виправило дані),
скрипт друкує як попередження, а не мовчки пропускає.
Зупинки, перевірені вручну, — scripts/data/checked-stops.json: їхню назву й точку оновлення не
змінює. Якщо в ГІС тепер інакше або змінились маршрути на такій зупинці, скрипт попереджає.
Сезонні зупинки (season) прибирає з маршрутів, поки вони не працюють, і повертає в сезон.

    python scripts/build-gis-routes.py             # завантажити з сервера (з мережі GitHub Actions)
    python scripts/build-gis-routes.py DIR         # з копії шарів (scripts … 0-*.geojson.gz)

Друкує, що змінилось проти попереднього scripts/data/gis-route-stops.json.
"""
import glob
import gzip
import json
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date
from pathlib import Path

BASE = 'https://gis.kyivcity.gov.ua/server/rest/services/Transport/UrbanPassengerLandTransport/FeatureServer'
UA = 'KyivMetroGO/1.0 (+https://github.com/4223843-create/KyivMetroGO)'
DATA = Path(__file__).with_name('data')
OUT, FIXES = DATA / 'gis-route-stops.json', DATA / 'gis-fixes.json'
CHECKED = DATA / 'checked-stops.json'
KINDS = {1: 'bus', 2: 'trolley', 3: 'tram'}
DIRS = {'Прямий': 'П', 'Зворотній': 'З'}
PAGE = 1000


def get(url, data):
    for i in range(4):
        try:
            req = urllib.request.Request(url, urllib.parse.urlencode(data).encode(), {'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                j = json.load(r)
            if 'error' in j:
                raise RuntimeError(j['error'])
            return j
        except Exception:  # noqa: BLE001
            if i == 3:
                raise
            time.sleep(10 * (i + 1))


def layer(n, src):
    """Записи шару: [(властивості, координати)]."""
    if src:
        with gzip.open(glob.glob(f'{src}/{n}-*')[0], 'rt', encoding='utf-8') as f:
            feats = json.load(f)['features']
    else:
        ids = sorted(get(f'{BASE}/{n}/query', {'where': '1=1', 'returnIdsOnly': 'true', 'f': 'json'})['objectIds'])
        feats = []
        for i in range(0, len(ids), PAGE):
            feats += get(f'{BASE}/{n}/query', {'objectIds': ','.join(map(str, ids[i:i + PAGE])), 'outFields': '*',
                                               'outSR': 4326, 'returnGeometry': str(n == 0).lower(), 'f': 'geojson'})['features']
        if len(feats) != len(ids):
            raise RuntimeError(f'шар {n}: {len(feats)} записів з {len(ids)}')
    return [(f['properties'], (f.get('geometry') or {}).get('coordinates')) for f in feats]


def num(ref):
    return int(''.join(ch for ch in ref if ch.isdigit()) or 0), ref


def read(src):
    stops = {}
    for p, xy in layer(0, src):
        stops[p['code1']] = [' '.join(p['name'].split()), round(xy[0], 5), round(xy[1], 5)]
    segs, service = defaultdict(list), defaultdict(list)
    for n, kind in KINDS.items():
        for p, _ in layer(n, src):
            if p['actual'] != 1:
                continue
            ref = ''.join(p['num_route'].split()).upper()
            seg = (p['order_'], p['from_code1'], p['to_code1'])
            extra = (p['napryamok2'] or '').strip()
            if extra:
                service[kind, ref, DIRS[extra.split()[0]]].append(seg)
            else:
                segs[kind, ref, DIRS[p['napryamok'].strip()]].append(seg)
    routes, broken = {}, []
    for key, a in segs.items():
        a.sort()
        seq = [a[0][1]]
        for _, u, v in a:
            if u != seq[-1]:
                if not any(s[1:] == (seq[-1], u) for s in service[key]):
                    broken.append((key, seq[-1], u))
                seq.append(u)
            seq.append(v)
        routes[key] = seq
    return stops, routes, broken


def apply_fixes(stops, routes):
    fx = json.load(open(FIXES, encoding='utf-8'))
    stale = []
    today, closed = f'{date.today():%m-%d}', set()
    for code, f in fx['stops'].items():
        if code not in stops:
            stale.append(f'зупинки {code} більше немає: {f["why"]}')
            continue
        if 'season' in f:
            if not f['season'][0] <= today <= f['season'][1]:
                closed.add(code)
            continue
        old, s = list(stops[code]), stops[code]
        s[0] = f.get('name', s[0])
        s[1:] = f.get('lon', s[1]), f.get('lat', s[2])
        if s == old:
            stale.append(f'{code} «{s[0]}»: у ГІС уже так')
    for f in fx['routes']:
        key = f['kind'], f['ref'], f['dir']
        seq, w = routes.get(key), f'{f["kind"]} {f["ref"]} {f["dir"]}'
        if not seq:
            stale.append(f'{w}: маршруту немає')
        elif 'drop' in f:
            if f['drop'] in seq:
                seq.remove(f['drop'])
            else:
                stale.append(f'{w}: зупинки {f["drop"]} уже немає')
        elif 'swap' in f:
            a, b = f['swap']
            if a in seq:
                seq[seq.index(a)] = b
            else:
                stale.append(f'{w}: зупинки {a} уже немає')
        else:
            at, new = f.get('before') or f['after'], f['insert']
            if at not in seq or any(c in seq for c in new):
                stale.append(f'{w}: зупинки {", ".join(new)} уже є або немає сусідньої {at}')
            else:
                i = seq.index(at) + ('after' in f)
                seq[i:i] = new
    for seq in routes.values():
        seq[:] = [c for c in seq if c not in closed]
    return stale


def keep_checked(stops, checked):
    """Назва й точка перевірених вручну зупинок лишаються; → що в ГІС тепер інакше."""
    lines = []
    for code, c in checked.items():
        if code not in stops:
            continue
        was = [c['name'], c['lon'], c['lat']]
        if stops[code] != was:
            lines.append(f'{code}: у ГІС {stops[code]}, лишаємо {was} (перевірено {c["date"]})')
            stops[code] = was
    return lines


def checked_routes(old, routes, checked):
    """Маршрути, що з'явились або зникли на перевірених вручну зупинках проти попередньої копії."""
    def at(items):
        out = defaultdict(set)
        for key, seq in items:
            for c in seq:
                out[c].add(' '.join(key))
        return out
    a = at(((k, r, d), [old['stops'][i][0] for i in seq]) for k, r, d, seq in old['routes'])
    b = at(routes.items())
    return [f'{code} «{c["name"]}»: −{sorted(a[code] - b[code])} +{sorted(b[code] - a[code])}'
            for code, c in checked.items() if a[code] != b[code]]


def compare(old, stops, routes):
    """Що змінилось проти попередньої копії — для перегляду перед комітом."""
    o_st = {s[0]: s[1:] for s in old['stops']}
    o_rt = {(k, r, d): [old['stops'][i][0] for i in seq] for k, r, d, seq in old['routes']}
    lines = [f'− маршрут {" ".join(k)}' for k in sorted(o_rt.keys() - routes.keys())]
    lines += [f'+ маршрут {" ".join(k)}' for k in sorted(routes.keys() - o_rt.keys())]
    for k in sorted(o_rt.keys() & routes.keys()):
        a, b = o_rt[k], routes[k]
        if a != b:
            gone = [o_st[c][0] for c in a if c not in b]
            new = [stops[c][0] for c in b if c not in a]
            lines.append(f'~ {" ".join(k)}: −{gone} +{new}' if gone or new else f'~ {" ".join(k)}: інший порядок')
    used = {c for seq in routes.values() for c in seq}
    lines += [f'~ {c}: {o_st[c]} → {stops[c]}' for c in sorted(used & o_st.keys()) if o_st[c] != stops[c]]
    return lines


def main(src=None):
    stops, routes, broken = read(src)
    print(f'ГІС: зупинок {len(stops)}, напрямків {len(routes)}, розривів {len(broken)}')
    for key, a, b in broken:
        print(f'::warning::розрив {" ".join(key)}: {stops[a][0]} … {stops[b][0]}')
    for line in apply_fixes(stops, routes):
        print(f'::warning::виняток не потрібен — {line}')
    checked = json.load(open(CHECKED, encoding='utf-8'))['stops']
    for line in keep_checked(stops, checked):
        print(f'::warning::перевірена зупинка — {line}')
    if OUT.exists():
        old = json.load(open(OUT, encoding='utf-8'))
        for line in checked_routes(old, routes, checked):
            print(f'::warning::маршрути на перевіреній зупинці змінились — {line}')
        diff = compare(old, stops, routes)
        print(f'змін проти попередньої копії: {len(diff)}', *diff, sep='\n')

    used = sorted({c for seq in routes.values() for c in seq}, key=num)
    idx = {c: i for i, c in enumerate(used)}
    order = sorted(routes, key=lambda k: (k[0], num(k[1]), k[2] != 'П'))
    rows = lambda items: ',\n'.join(json.dumps(x, ensure_ascii=False, separators=(',', ':')) for x in items)
    note = ('Муніципальний наземний транспорт: міський ГІС Києва + винятки з gis-fixes.json. '
            'Збирає scripts/build-gis-routes.py, не редагувати вручну')
    OUT.write_text(f'{{"note":{json.dumps(note, ensure_ascii=False)},\n"date":"{date.today().isoformat()}",\n'
                   f'"stops":[\n{rows([c, *stops[c]] for c in used)}\n],\n'
                   f'"routes":[\n{rows([*k, [idx[c] for c in routes[k]]] for k in order)}\n]}}\n', encoding='utf-8')
    print(f'записано {OUT.name}: зупинок {len(used)}, маршрутів {len({k[:2] for k in routes})}, напрямків {len(routes)}')


if __name__ == '__main__':
    main(*sys.argv[1:2])
