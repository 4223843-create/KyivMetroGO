"""Зупинки й маршрути для public/ground-stops.json (пошук зупинок і «Маршрут»).

  - муніципальні автобуси, тролейбуси й трамваї — міський ГІС (scripts/data/gis-route-stops.json,
    збирає build-gis-routes.py; Linka, 2026-12-22);
  - маршрутки й приміські автобуси — OSM (scripts/data/ground-osm-base.json). Їхню зупинку, що
    збігається з муніципальною, замінюємо нею: одне місце — одна зупинка з назвою з ГІС.

    python scripts/build-ground-routes.py scripts/data/gis-route-stops.json scripts/data/ground-osm-base.json public/ground-stops.json

Пише stops (near лишається попереднім, його рахує ground-walks.py) і routes.
"""
import json
import math
import re
import sys
from collections import Counter, defaultdict

LAT2CYR = str.maketrans('ABCEHIKMOPTXYaceiopxy', 'АВСЕНІКМОРТХУасеіорху')
TWIN_M = 250             # однакова назва ближче за це — та сама зупинка (два боки вулиці, OSM і ГІС)
SNAP_M = 60              # зупинка OSM ближче за це до муніципальної — та сама, хоч назва й інша
# Автобуси OSM, яких немає ні в місті, ні в EasyWay (звірка 2026-12-21). Приміські (393, 719…) лишаються
DEAD_OSM_BUS = {'3', '15', '118', '403(781)'}
# У OSM позначені автобусами, а насправді це маршрутки
OSM_BUS_IS_MINIBUS = {'442', '442Д', '402(780)', '188'}
# Маршрутки з OSM, яких немає в EasyWay (перевірки 2026-12-18 і 2026-12-21) — найімовірніше, вже не ходять
DEAD_MINIBUS = {'152', '461', '497-К', '500', '525', '559', '7А', '7Б', '98(339-11)', '99(343-3)', '753Д'}
# Службові позначки в назвах ГІС: висадка й посадка видні з місця зупинки в маршруті, напрямок — з кінцевої
SERVICE = re.compile(r'\s*\((?:(?:для )?(?:висадк[аи]|посадк[аи]|кінцева)(?: пасажирів)?|до .*)\)$')
ON_REQUEST = ' (на вимогу)'
GENERIC = re.compile(r'^«?(на вимогу|технічна зупинка)\b', re.I)     # не назва кінцевої
TYPE_WORDS = {'вул', 'вулиця', 'просп', 'проспект', 'пр', 'пл', 'площа', 'пров', 'провулок', 'бульв', 'бульвар', 'бул',
              'ш', 'шосе', 'ст', 'станція', 'метро', 'м', 'лшт', 'залізнична', 'імені', 'ім', 'масив', 'ж', 'н',
              'мікрорайон', 'село', 'с', 'торговий', 'торгівельний', 'центр', 'тц', 'трц', 'та', 'і', 'й'}
KX = 111320 * math.cos(math.radians(50.45))
KY = 110540


def norm_ref(r):
    r = re.sub(r'\s+', '', str(r or '')).upper().translate(LAT2CYR)
    return re.sub(r'^(МТ|ТР|А(?=\d))', '', r)


def num(ref):
    return int(re.sub(r'\D', '', ref) or 0), ref


def dist(a, b):
    return math.hypot((a[1] - b[1]) * KX, (a[2] - b[2]) * KY)


def words(name):
    """Слова назви без типу («вул.», «ст. м.»), дужок, апострофів і порядкових закінчень."""
    s = re.sub(r"['ʼ’`]", '', re.sub(r'\([^)]*\)', ' ', name.translate(LAT2CYR).lower()))
    s = re.sub(r'(\d)-?(ша|га|тя|та|ма|ий|а|я|й)\b', r'\1', s)
    w = re.findall(r'\w+', s)
    return [x for x in w if x not in TYPE_WORDS] or w


def same_name(a, b):
    x, y = words(a), words(b)
    if sorted(x) == sorted(y):
        return True
    if x[-1] != y[-1]:
        return False
    # «Вул. Л. Руденко» — «вул. Лариси Руденко»: прізвище те саме, ім'я скорочене або пропущене
    short, long = sorted((x[:-1], y[:-1]), key=len)
    return all(any(v.startswith(w) if len(w) == 1 else v == w for v in long) for w in short)


def terminal(stops, seq):
    """Назва кінцевої — остання зупинка з назвою, без уточнень у дужках;
    «просп. Броварський (ст. м. «Лісова»)» — це метро «Лісова»."""
    name = next((stops[i][0] for i in reversed(seq) if not GENERIC.match(stops[i][0])), stops[seq[-1]][0])
    metro = re.search(r'\((ст\. м\. «[^»]+»)\)$', name)
    return metro[1] if metro else re.sub(r'\s*\([^()]*\)$', '', name)


def unify_twins(stops):
    """Одна зупинка, по-різному записана на двох боках вулиці, — одна назва (застосунок зливає однакові)."""
    base = lambda s: re.sub(r'^(станція ЛШТ|Залізнична станція) ', 'ст. ', s[0].removesuffix(ON_REQUEST)).lower()
    groups = defaultdict(list)
    for s in stops:
        groups[base(s)].append(s)
    # Без «на вимогу», якщо другий бік постійний; «ст. «…»» замість «станція ЛШТ»; повніша назва
    rank = lambda n: (n.endswith(ON_REQUEST), 'ЛШТ' in n, -len(n))
    for g in groups.values():
        for s in g:
            s.append(min((t[0] for t in g if dist(s, t) <= TWIN_M), key=rank))
    for s in stops:
        s[0] = s.pop()


def city_stops(gis):
    """Зупинки знімка ГІС: [назва без службових позначок, lon, lat]."""
    stops = [[SERVICE.sub('', name), lon, lat] for _, name, lon, lat in gis['stops']]
    unify_twins(stops)
    return stops


def main(gis_path, base_path, out_path):
    gis = json.load(open(gis_path, encoding='utf-8'))
    base = json.load(open(base_path, encoding='utf-8'))
    stats = Counter()

    stops = city_stops(gis)
    routes = []
    for kind, ref, _, seq in gis['routes']:
        routes.append([kind, ref, terminal(stops, seq), seq])
    municipal = {(k, norm_ref(r)) for k, r, _, _ in routes}
    stats['муніципальних маршрутів'] = len(municipal)

    # Маршрутки й приміські: зупинка OSM → муніципальна (та сама назва поруч або те саме місце)
    n_city, mapped = len(stops), {}

    def stop_of(i):
        if i not in mapped:
            s = base['stops'][i]
            near = sorted((dist(s, stops[j]), j) for j in range(n_city)
                          if abs(s[1] - stops[j][1]) < 0.004 and abs(s[2] - stops[j][2]) < 0.0025)
            hit = next((j for d, j in near if d <= TWIN_M and same_name(s[0], stops[j][0])), None)
            if hit is None and near and near[0][0] <= SNAP_M:
                hit = near[0][1]
            if hit is None:
                stops.append(list(s))
                hit = len(stops) - 1
                stats['зупинок лише з OSM'] += 1
            mapped[i] = hit
        return mapped[i]

    kept = set()
    for kind, ref, to, seq in base['routes']:
        r = norm_ref(ref)
        if kind == 'bus' and r in OSM_BUS_IS_MINIBUS:
            kind = 'minibus'
        # Муніципальні з OSM — зі старими назвами («А2», «А5») чи без назв — уже є з ГІС
        if (kind, r) in municipal or kind in ('tram', 'trolley') \
                or (kind == 'bus' and r in DEAD_OSM_BUS) or (kind == 'minibus' and r in DEAD_MINIBUS):
            continue
        ids = []
        for i in seq:
            j = stop_of(i)
            if not ids or ids[-1] != j:
                ids.append(j)
        if len(ids) >= 2:
            routes.append([kind, ref, (to or '').strip() or stops[ids[-1]][0], ids])
            kept.add((kind, ref))
    stats['маршруток і приміських з OSM'] = len(kept)

    # Лише зупинки, через які йде хоч один маршрут; near — попередній, якщо точка не змінилась
    used = sorted({i for r in routes for i in r[3]})
    remap = {old: new for new, old in enumerate(used)}
    gs = json.load(open(out_path, encoding='utf-8'))
    near = {(s[1], s[2]): s[3] for s in gs['stops']}
    gs['stops'] = [[*stops[i], near.get(tuple(stops[i][1:]), [])] for i in used]
    gs['routes'] = [[*r[:3], [remap[i] for i in r[3]]] for r in routes]
    # Розклад маршрутів і напрямків, яких уже немає (новий порахує ground-intervals.py)
    for field, n in (('intervals', 2), ('hours', 3)):
        ours = {'|'.join(r[:n]) for r in routes}
        gs[field] = {k: v for k, v in (gs.get(field) or {}).items() if k in ours}
    json.dump(gs, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(dict(stats), f'усього: маршрутів {len({tuple(r[:2]) for r in routes})}, напрямків {len(routes)}, зупинок {len(used)}')


if __name__ == '__main__':
    main(*sys.argv[1:4])
