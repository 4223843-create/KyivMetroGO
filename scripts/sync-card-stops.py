"""Муніципальний транспорт у картках станцій (public/stations.json, connections.stops) — з міського ГІС.

Рядок картки знає свою зупинку: поле gis — коди стовпчиків ГІС (один або кілька сусідніх, що
разом є однією зупинкою). Назву, маршрути, напрямки (towards) й кінцеві (terminal) скрипт бере
зі знімка scripts/data/gis-route-stops.json; відстані й маршрутки не змінює.
  from_sign — рядок для маршрутів з таблички виходу: лише вони, а не всі, що тут зупиняються;
  far — зупинка далі 250 м (Linka, 2026-12-22): за 250–500 м — лише маршрути, яких ближче до станції
  немає (і не далі 750 м пішки); станції швидкісного трамвая — до 5 км пішки, у картці найближчої станції метро;
  from_closed_exit — копія рядка закритого виходу біля найближчого відкритого: лише те, чого в
  зупинках відкритого немає.

    python scripts/sync-card-stops.py                 # лише показати, що розійшлося
    python scripts/sync-card-stops.py --write 20261222

Наприкінці — зупинки до 250 м від виходу, яких у картці немає. Щоб додати таку: рядок із exit, gis,
distance_m (пішки — scripts/card-walks.py) і порожнім routes у connections.stops, далі --write.
Потім — маршрути, яких у картці немає, хоча вони стають за 250–500 м: їм потрібен рядок far.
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
FAR_M = 500              # до цієї — лише маршрути, яких ближче немає
FAR_WALK_M = 750         # …якщо пішки не далі
KINDS = ('bus', 'trolley', 'tram')
ORDER = ('name', 'exit', 'distance_m', 'gis', 'routes', 'towards', 'terminal', 'from_sign', 'far', 'from_closed_exit')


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
    out = [m for c in row['gis'] for m in at.get(c, ())]
    if row.get('from_sign') or row.get('far'):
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
    diff, absent, further, gone = [], [], [], []
    walk = {}                                        # (станція, код) → найменша відстань пішки, якщо порахована
    points = json.load(open(HERE / 'data/card-stop-points.json', encoding='utf-8'))
    for p, c, w in zip(points['points'], points['codes'], json.load(open(HERE / 'data/card-stop-walks.json'))):
        if w[0] is not None:
            walk[p[0], c] = min(w[0], walk.get((p[0], c), 1e9))
    for s in data['stations']:
        con = s.get('connections') or {}
        rows, out = con.get('stops') or [], []
        own = defaultdict(set)                       # вихід → (вид, номер, напрямок) у його власних рядках
        for r in rows:
            if r.get('gis') and not r.get('from_closed_exit'):
                own[r['exit']] |= {m[:3] for m in marks_of(r, at)}
        for r in rows:
            lost = [c for c in r.get('gis', []) if c not in stops]
            if lost:
                # Зупинки немає в сьогоднішньому ГІС (місто тимчасово змінило схему): рядок лишаємо як був
                gone.append(f'{s["name"]}, вихід {r["exit"]}: {r.get("name", "")} ({", ".join(lost)})')
            elif r.get('gis'):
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
        have = {(k, ref) for r in out for k, refs in r['routes'].items() for ref in refs}
        miss = defaultdict(list)
        for c in at.keys() - shown:
            m = min((bg.dist(stops[c], [None, *e]) for e in exits), default=1e9)
            if CARD_M < m <= FAR_M and walk.get((s['slug'], c), 0) <= FAR_WALK_M:
                for k, ref, _, _, place in at[c]:
                    if (k, ref) not in have and place != 'end':
                        miss[k, ref].append((round(m), stops[c][0], c))
            if m <= CARD_M:
                absent.append(f'{s["name"]}: {stops[c][0]} ({c}, {m:.0f} м) — ' + ', '.join(sorted({f'{k} {r}' for k, r, *_ in at[c]})))
        further += [f'{s["name"]}: {k} {ref} — {name} ({c}, {m} м)' for (k, ref), v in miss.items() for m, name, c in [min(v)]]
    print(f'рядків, що розійшлися з ГІС: {len(diff)}', *diff, sep='\n')
    print(f'\nрядків, чиїх зупинок немає в ГІС (лишаємо як були): {len(gone)}', *gone, sep='\n')
    print(f'\nзупинок до {CARD_M} м від виходу, яких немає в картці: {len(absent)}', *sorted(absent), sep='\n')
    print(f'\nмаршрутів за {CARD_M}–{FAR_M} м, яких немає в картці: {len(further)}', *sorted(further), sep='\n')
    if version:
        data['version'] = int(version)
        body = json.dumps(data, ensure_ascii=False, indent=2).replace('\n', '\r\n')
        open(STATIONS, 'w', encoding='utf-8', newline='').write(body + ('\r\n' if raw.endswith('\n') else ''))


if __name__ == '__main__':
    main(sys.argv[2] if sys.argv[1:2] == ['--write'] else None)
