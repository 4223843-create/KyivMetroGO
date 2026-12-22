"""Муніципальний транспорт у картках станцій (public/stations.json, connections.stops) — з міського ГІС.

Рядок картки знає свою зупинку: поле gis — коди стовпчиків ГІС (один або кілька сусідніх, що
разом є однією зупинкою). Назву, маршрути, напрямки (towards) й кінцеві (terminal) скрипт бере
зі знімка scripts/data/gis-route-stops.json; відстані й маршрутки не змінює.
  from_sign — рядок для маршрутів з таблички виходу: лише вони, а не всі, що тут зупиняються;
  from_closed_exit — копія рядка закритого виходу біля найближчого відкритого: лише те, чого в
  зупинках відкритого немає.

    python scripts/sync-card-stops.py                 # лише показати, що розійшлося
    python scripts/sync-card-stops.py --write 20261222

Наприкінці — зупинки до 250 м від виходу, яких у картці немає. Щоб додати таку: рядок із exit, gis,
distance_m (пішки — scripts/card-walks.py) і порожнім routes у connections.stops, далі --write.
"""
import importlib.util
import json
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).parent
STATIONS = HERE.parent / 'public/stations.json'
_spec = importlib.util.spec_from_file_location('bg', HERE / 'build-ground-routes.py')
bg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bg)

CARD_M = 250             # зупинки до цієї відстані від виходу (по прямій) показуємо в картці
KINDS = ('bus', 'trolley', 'tram')
ORDER = ('name', 'exit', 'distance_m', 'gis', 'routes', 'towards', 'terminal', 'from_sign', 'from_closed_exit')


def load():
    """→ (зупинки {код: [назва, lon, lat]}, що на них зупиняється {код: [(вид, номер, напрямок, кінцева, місце)]})."""
    gis = json.load(open(HERE / 'data/gis-route-stops.json', encoding='utf-8'))
    codes = [s[0] for s in gis['stops']]
    stops = bg.city_stops(gis)
    at = defaultdict(list)
    for kind, ref, d, seq in gis['routes']:
        to = bg.terminal(stops, seq)
        for j, i in enumerate(seq):
            # Далі лише сусідній стовпчик тієї самої зупинки — тут уже висадка
            last = all(stops[x][0] == stops[i][0] for x in seq[j + 1:])
            at[codes[i]].append((kind, ref, d, to, 'end' if last else 'start' if j == 0 else 'mid'))
    return dict(zip(codes, stops)), at


def marks_of(row, at):
    out = [m for c in row['gis'] for m in at[c]]
    if row.get('from_sign'):
        signed = {(k, bg.norm_ref(r)) for k, refs in row['routes'].items() for r in refs}
        out = [m for m in out if (m[0], bg.norm_ref(m[1])) in signed]
    return out


def fill(row, stops, marks):
    """Рядок картки з назвою, маршрутами, напрямками й кінцевими за ГІС; маршрутки — як були."""
    new = {'routes': {}, 'towards': {}, 'terminal': {}}
    for kind in KINDS:
        for ref in sorted({m[1] for m in marks if m[0] == kind}, key=bg.num):
            mine = [m for m in marks if m[:2] == (kind, ref)]
            to = list(dict.fromkeys(m[3] for m in sorted(mine, key=lambda m: m[2] != 'П') if m[4] != 'end'))
            places = {m[4] for m in mine}
            term = ('both' if to else 'end') if 'end' in places else 'start' if 'start' in places else None
            new['routes'].setdefault(kind, []).append(ref)
            if to:
                new['towards'].setdefault(kind, {})[ref] = to
            if term:
                new['terminal'].setdefault(kind, {})[ref] = term
    for field, by_kind in new.items():
        if 'minibus' in row.get(field, {}):
            by_kind['minibus'] = row[field]['minibus']
    out = {**row, 'name': stops[row['gis'][0]][0], **new}
    return {k: out[k] for k in ORDER if k == 'routes' or out.get(k) not in (None, {})}


def text(row):
    refs = lambda k: ' '.join(r + {'start': '^', 'end': '$', 'both': '±'}.get(row.get('terminal', {}).get(k, {}).get(r), '')
                              + '→' + '/'.join(row.get('towards', {}).get(k, {}).get(r, [])) for r in row['routes'][k])
    return f'{row["name"]}: ' + '; '.join(f'{k} {refs(k)}' for k in KINDS if k in row['routes'])


def main(version=None):
    raw = open(STATIONS, encoding='utf-8-sig', newline='').read()
    data = json.loads(raw)
    stops, at = load()
    diff, absent = [], []
    for s in data['stations']:
        con = s.get('connections') or {}
        rows, out = con.get('stops') or [], []
        own = defaultdict(set)                       # вихід → (вид, номер, напрямок) у його власних рядках
        for r in rows:
            if r.get('gis') and not r.get('from_closed_exit'):
                own[r['exit']] |= {m[:3] for m in marks_of(r, at)}
        for r in rows:
            if r.get('gis'):
                marks = marks_of(r, at)
                if r.get('from_closed_exit'):
                    marks = [m for m in marks if m[:3] not in own[r['exit']]]
                new = fill(r, stops, marks)
                if new != r:
                    diff.append(f'{s["name"]}, вихід {r["exit"]}: {text(r)}  ⇒  {text(new)}')
                r = new
            if r['routes']:
                out.append(r)
        if rows:
            con['stops'] = out
        exits = [e['coordinates'] for g in (s.get('exits_catalog') or {}).values() for e in g.get('exit_numbers') or []
                 if e.get('coordinates')]
        shown = {c for r in rows for c in r.get('gis', [])}
        for c in at.keys() - shown:
            m = min((bg.dist(stops[c], [None, *e]) for e in exits), default=1e9)
            if m <= CARD_M:
                absent.append(f'{s["name"]}: {stops[c][0]} ({c}, {m:.0f} м) — ' + ', '.join(sorted({f'{k} {r}' for k, r, *_ in at[c]})))
    print(f'рядків, що розійшлися з ГІС: {len(diff)}', *diff, sep='\n')
    print(f'\nзупинок до {CARD_M} м від виходу, яких немає в картці: {len(absent)}', *sorted(absent), sep='\n')
    if version:
        data['version'] = int(version)
        body = json.dumps(data, ensure_ascii=False, indent=2).replace('\n', '\r\n')
        open(STATIONS, 'w', encoding='utf-8', newline='').write(body + ('\r\n' if raw.endswith('\n') else ''))


if __name__ == '__main__':
    main(sys.argv[2] if sys.argv[1:2] == ['--write'] else None)
