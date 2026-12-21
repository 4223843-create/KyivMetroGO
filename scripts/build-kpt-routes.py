"""Зупинки й маршрути для public/ground-stops.json: комунальний транспорт — за розкладом
Київпастрансу (GTFS), маршрутки й приміські — з OSM (Linka, 2026-12-18).

У GTFS КП на рейс лише 3–6 контрольних зупинок і приблизна траса (shapes), тож:
  - список маршрутів КП і кінцеві — з GTFS (лише ті, за якими є рейси);
  - маршрут КП, що є в OSM і проходить біля всіх контрольних зупинок КП, — порядок зупинок з OSM;
  - інакше (немає в OSM або в OSM іде інакше) — зупинки OSM уздовж траси КП, по порядку;
  - маршрути OSM видів трамвай/тролейбус/автобус з номером КП, яких у КП немає чи які
    замінено, — прибираємо; маршрутки й приміські автобуси (номери не з КП) — лишаються.
  - «42тр», «14т» (автобус на заміну тролейбуса/трамвая на тій самій трасі) — не окремий
    маршрут, а той самий 42 / 14 (MERGE_REPLACEMENT).

    python scripts/build-kpt-routes.py gtfs.zip kyiv.osm.pbf scripts/data/ground-osm-base.json public/ground-stops.json \\
        scripts/data/ew-route-stops.json

Порядок зупинок маршрутів, що є в ew-route-stops.json, — з EasyWay (Linka, 2026-12-21).

Пише stops (без near — їх рахує ground-walks.py) і routes у public/ground-stops.json.
"""
import csv
import io
import json
import math
import re
import sys
import zipfile
from collections import Counter, defaultdict

import numpy as np
import osmium
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

KIND = {'0': 'tram', '11': 'trolley', '3': 'bus'}
LAT2CYR = str.maketrans('ABCEHKMOPTX', 'АВСЕНКМОРТХ')
CLUSTER_M = 250          # однакова назва ближче за це — одна зупинка (як у build-ground-stops.py)
CHECK_M = 500            # контрольна зупинка КП далі за це від маршруту OSM — маршрут OSM неправильний
ON_ROUTE_M = 45          # зупинка OSM не далі за це від траси КП — на маршруті
MAX_JUMP_M = 3000        # стрибок між сусідніми точками траси більший — траса розірвана, не беремо
MIN_GAP_M = 90           # дві зупинки ближче за це вздовж траси — одна (пари з обох боків вулиці)
MERGE_REPLACEMENT = True
MIN_OSM_STOPS = 8        # маршрут OSM з меншою кількістю зупинок в обидва боки — обрізаний
SHORT_DIR = 0.5          # напрямок трамвая коротший за цю частку іншого — обрізаний, беремо дзеркало
# Розклад КП відстає від новин (перевірка 2026-12-21, reports/routes-two-sources-2026-12-21.md):
# трамваї, що повернулися 03.12.2026 після ремонту шляхопроводу біля «Чернігівської», у розкладі
# ще відсутні — лишаємо їх з OSM, а не прибираємо
RETURNED_TRAMS = {'4', '5', '22', '23', '27', '28', '32', '33', '35'}
# Тролейбус 37А (ст. м. «Лісова» – вул. Закревського) є в OSM і EasyWay, але не в розкладі КП.
# Порядок зупинок у відношенні OSM переплутаний (2026-12-21), тож для «Маршруту» поки не беремо
KEEP_OSM_TROLLEY = set()
# Швидкісний трамвай 4 «Райдужний» – «Милославська» (7 станцій, лише в будні) — ділянка трамвая 5
# (Вікіпедія, EasyWay 2026-12-21); ні в розкладі КП, ні в OSM його немає
TRAM4_ENDS = ('Милославська', 'Райдужний')
# Звірка з EasyWay 2026-12-21:
# 50-КР — автобус на заміну тролейбуса 50 під час зупинки електротранспорту 02.12.2026,
# скасований 03.12 (новини), але ще в розкладі КП
DEAD_KPT = {('bus', '50КР')}
# Автобуси OSM без маршруту КП: «А2», «А5»… — старі назви тих самих автобусів 2, 5…; 3, 15, 118, 403 —
# немає ні в КП, ні в EasyWay. Приміські (393, 719…) лишаються — вони є в EasyWay
DEAD_OSM_BUS = {'2', '5', '21', '56', '58', '78', '104', '3', '15', '118', '403(781)'}
# У OSM позначені автобусами, а в EasyWay це маршрутки
OSM_BUS_IS_MINIBUS = {'442', '442Д', '402(780)', '188'}
# Автобус-заміна, який не зливаємо з тролейбусом: тролейбус 36 не ходить з 09.2024
# (шляхопровід Лугова/Богатирська), їздить лише автобус 36-ТР
NO_MERGE = {'36ТР', '33Т'}  # 33Т — автобус ДВРЗ – вул. Солов'яненка (EasyWay 10326), не трамвай 33
GENERIC_STOP = re.compile(r'^\s*(на вимогу|технічна зупинка|(тр\s*)?№\s*\d+)\s*$', re.I)
EW_SNAP_M = 60          # зупинка EasyWay ближче за це до зупинки OSM — та сама
# Маршрути EasyWay, яких ще немає в розкладі КП: тролейбус 37А (Лісова – Закревського,
# відновлено 16.12.2026, kyiv24.news; OSM має маршрут, але з переплутаним порядком зупинок)
EW_ADD = {('trolley', '37А'), ('tram', '4'), ('bus', '33Т')}   # трамвай 4 — швидкісний, EasyWay light-rail
# Маршрутки з OSM, яких немає в EasyWay (перевірка 2026-12-18, reports/minibuses-vs-easyway-2026-12-18.md):
# найімовірніше, вже не ходять — прибираємо
DEAD_MINIBUS = {'152', '461', '497-К', '500', '525', '559', '7А', '7Б', '98(339-11)', '99(343-3)',
                '753Д'}  # 753Д: немає в EasyWay (звірка 2026-12-21)
KX = 111320 * math.cos(math.radians(50.45))
KY = 110540


def norm(r):
    r = re.sub(r'\s+', '', str(r or '')).upper().translate(LAT2CYR)
    return re.sub(r'^(МТ|ТР)', '', r)


def xy(lat, lon):
    return (lon * KX, lat * KY)


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def project(p, line, cum):
    """(відстань до лінії, відстань уздовж лінії від початку)."""
    best = (1e18, 0.0)
    for i, (a, b) in enumerate(zip(line, line[1:])):
        dx, dy = b[0] - a[0], b[1] - a[1]
        L2 = dx * dx + dy * dy
        t = 0 if L2 == 0 else max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2))
        q = (a[0] + t * dx, a[1] + t * dy)
        d = dist(p, q)
        if d < best[0]:
            best = (d, cum[i] + t * math.sqrt(L2))
    return best


def cumlen(line):
    c = [0.0]
    for a, b in zip(line, line[1:]):
        c.append(c[-1] + dist(a, b))
    return c


def clean(name):
    name = re.sub(r'\s+', ' ', str(name or '')).strip()
    return name.replace('"', '«', 1).replace('"', '»', 1) if name.count('"') == 2 else name


class OsmStops(osmium.SimpleHandler):
    """Усі зупинки громадського транспорту з назвою (не лише ті, що в маршрутах OSM)."""

    def __init__(self):
        super().__init__()
        self.pts = []      # (назва, lon, lat, трамвайна)

    @staticmethod
    def is_stop(t):
        if t.get('light_rail') == 'yes' or t.get('station') == 'light_rail' or t.get('tram') == 'yes':
            return t.get('railway') in ('tram_stop', 'platform', 'station', 'halt', 'stop') \
                or t.get('public_transport') in ('platform', 'stop_position', 'station')
        return (t.get('highway') == 'bus_stop' or t.get('railway') == 'tram_stop'
                or t.get('public_transport') == 'platform' or t.get('amenity') == 'bus_station') \
            and t.get('railway') not in ('platform', 'station', 'halt') and t.get('subway') != 'yes' \
            and t.get('train') != 'yes'

    def node(self, n):
        if 'name' in n.tags and self.is_stop(n.tags):
            self.pts.append((clean(n.tags['name']), n.location.lon, n.location.lat, self.is_tram(n.tags)))

    def way(self, w):
        if 'name' in w.tags and self.is_stop(w.tags):
            pts = [(nd.lon, nd.lat) for nd in w.nodes if nd.location.valid()]
            if pts:
                self.pts.append((clean(w.tags['name']), sum(p[0] for p in pts) / len(pts),
                                 sum(p[1] for p in pts) / len(pts), self.is_tram(w.tags)))

    @staticmethod
    def is_tram(t):
        return t.get('railway') == 'tram_stop' or t.get('tram') == 'yes' \
            or t.get('light_rail') == 'yes' or t.get('station') == 'light_rail'


DRIVE = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential',
         'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link',
         'living_street', 'service', 'busway', 'road'}
SNAP_M = 80              # точка траси КП далі за це від дороги — лишається як є


class Roads(osmium.SimpleHandler):
    """Дороги й трамвайні колії: траса КП груба (точки через 200–5000 м), тож
    між сусідніми точками прокладаємо найкоротший шлях мережею OSM."""

    def __init__(self):
        super().__init__()
        self.edges = {'road': [], 'tram': []}
        self.coords = {}

    def way(self, w):
        t = w.tags
        net = 'tram' if t.get('railway') in ('tram', 'light_rail') else \
            'road' if t.get('highway') in DRIVE else None
        if not net:
            return
        prev = None
        for nd in w.nodes:
            if not nd.location.valid():
                prev = None
                continue
            self.coords[nd.ref] = xy(nd.location.lat, nd.location.lon)
            if prev is not None:
                self.edges[net].append((prev, nd.ref))
            prev = nd.ref


class Net:
    def __init__(self, edges, coords):
        ids = sorted({n for e in edges for n in e})
        idx = {n: i for i, n in enumerate(ids)}
        self.xy = np.array([coords[n] for n in ids]) if ids else np.zeros((0, 2))
        a = np.array([idx[u] for u, _ in edges]); b = np.array([idx[v] for _, v in edges])
        w = np.hypot(*(self.xy[a] - self.xy[b]).T) + 0.01
        n = len(ids)
        self.g = coo_matrix((np.concatenate([w, w]), (np.concatenate([a, b]), np.concatenate([b, a]))), shape=(n, n)).tocsr()
        self.tree = cKDTree(self.xy)
        self.cache = {}

    def match(self, line):
        """Груба траса → траса дорогами (де шлях не знайшовся — пряма)."""
        d, nodes = self.tree.query(np.array(line), distance_upper_bound=SNAP_M)
        out = [line[0]]
        for k in range(1, len(line)):
            u, v = nodes[k - 1], nodes[k]
            path = None
            if np.isfinite(d[k - 1]) and np.isfinite(d[k]) and u != v:
                straight = dist(line[k - 1], line[k])
                key = (int(u), int(v))
                if key not in self.cache:
                    dd, pred = dijkstra(self.g, indices=int(u), limit=max(3 * straight, straight + 800),
                                        return_predecessors=True)
                    p = None
                    if np.isfinite(dd[v]):
                        p, x = [], int(v)
                        while x != int(u) and x >= 0:
                            p.append(x)
                            x = pred[x]
                        p.reverse()
                    self.cache[key] = p
                path = self.cache[key]
            if path:
                out.extend((float(self.xy[i][0]), float(self.xy[i][1])) for i in path)
            out.append(line[k])
        return out


def main(gtfs, pbf, base_path, out_path, ew_path=None):
    base = json.load(open(base_path, encoding='utf-8'))
    stops = [list(s) for s in base['stops']]            # [назва, lon, lat]
    by_name = defaultdict(list)
    for i, (name, lon, lat) in enumerate(stops):
        by_name[re.sub(r'[^\w]', '', name.lower())].append(i)

    # Усі зупинки OSM: нові додаємо в кінець, однакова назва поруч — та сама зупинка
    h = OsmStops()
    h.apply_file(pbf, locations=True, idx='flex_mem')
    # Трамвайні зупинки: з трамвайних маршрутів OSM і з тегами railway=tram_stop / tram=yes
    tram_stops = {i for r in base['routes'] if r[0] == 'tram' for i in r[3]}
    added = 0
    for name, lon, lat, is_tram in h.pts:
        key = re.sub(r'[^\w]', '', name.lower())
        p = xy(lat, lon)
        same = [i for i in by_name.get(key, []) if dist(p, xy(stops[i][2], stops[i][1])) < CLUSTER_M]
        if same:
            if is_tram:
                tram_stops.update(same)
            continue
        stops.append([name, round(lon, 5), round(lat, 5)])
        by_name[key].append(len(stops) - 1)
        if is_tram:
            tram_stops.add(len(stops) - 1)
        added += 1
    sxy = [xy(lat, lon) for _, lon, lat in stops]

    roads = Roads()
    roads.apply_file(pbf, locations=True, idx='flex_mem')
    nets = {k: Net(e, roads.coords) for k, e in roads.edges.items()}
    del roads
    print(f'мережа: доріг {nets["road"].xy.shape[0]} вузлів, колій {nets["tram"].xy.shape[0]}')
    print(f'зупинок OSM: з маршрутів {len(base["stops"])}, усього з назвою +{added}')

    # Розклад КП
    z = zipfile.ZipFile(gtfs)
    R = lambda f: list(csv.DictReader(io.TextIOWrapper(z.open(f + '.txt'), encoding='utf-8-sig')))
    routes = {r['route_id']: r for r in R('routes')}
    gstops = {s['stop_id']: (s['stop_name'], xy(float(s['stop_lat']), float(s['stop_lon']))) for s in R('stops')}
    trips = {t['trip_id']: t for t in R('trips')}
    tstops = defaultdict(list)
    for r in R('stop_times'):
        tstops[r['trip_id']].append((int(r['stop_sequence']), r['stop_id']))
    shapes = defaultdict(list)
    for r in R('shapes'):
        shapes[r['shape_id']].append((int(r['shape_pt_sequence']), xy(float(r['shape_pt_lat']), float(r['shape_pt_lon']))))
    shapes = {k: [p for _, p in sorted(v)] for k, v in shapes.items()}

    def key_of(rt):
        kind = KIND.get(rt['route_type'])
        ref = rt['route_short_name'].strip()
        if not kind or (kind, norm(ref)) in DEAD_KPT:
            return None
        m = re.fullmatch(r'(\d+[А-ЯA-Z]?)(тр|т)', ref, re.I)
        if MERGE_REPLACEMENT and kind == 'bus' and m and norm(ref) not in NO_MERGE:
            base_kind = 'trolley' if m.group(2).lower() == 'тр' else 'tram'
            return (base_kind, norm(m.group(1)), True)
        return (kind, norm(ref), False)

    kpt = defaultdict(lambda: {'refs': Counter(), 'names': set(), 'dirs': defaultdict(lambda: {'shapes': Counter(), 'trips': []}), 'stops': set()})
    for tid, t in trips.items():
        k = key_of(routes[t['route_id']])
        if not k or tid not in tstops:
            continue
        e = kpt[k[:2]]
        if not k[2]:
            e['refs'][routes[t['route_id']]['route_short_name'].strip()] += 1
            e['names'].add(routes[t['route_id']]['route_long_name'])
        d = e['dirs'][t['direction_id']]
        d['shapes'][t['shape_id']] += 1
        seq = [s for _, s in sorted(tstops[tid])]
        d['trips'].append(seq)
        if not k[2]:
            e['stops'].update(seq)
    # Лише заміна без основного маршруту (напр. тролейбус не ходить зовсім) — лишаємо як є
    for k, e in kpt.items():
        if not e['refs']:
            e['refs'][k[1]] += 1

    osm = defaultdict(list)
    for r in base['routes']:
        if r[0] in ('tram', 'trolley', 'bus'):
            osm[(r[0], norm(r[1]))].append(r)

    def osm_ok(k):
        # Обрізане відношення OSM (напр. трамвай 22: 3 і 5 зупинок замість 29) — краще траса КП
        if max(len(r[3]) for r in osm[k]) < MIN_OSM_STOPS:
            return False
        lines = []
        for _, _, _, seq in osm[k]:
            line = [sxy[i] for i in seq]
            lines.append((line, cumlen(line)))
        for sid in kpt[k]['stops']:
            name, p = gstops[sid]
            if re.search(r'депо|ТРЕД|обід', name, re.I):
                continue
            if min(project(p, l, c)[0] if len(l) > 1 else dist(p, l[0]) for l, c in lines) > CHECK_M:
                return False
        return True

    def along(line, only=None):
        """Зупинки OSM уздовж траси, по порядку (only — лише з цієї множини, напр. трамвайні)."""
        cum = cumlen(line)
        x0, x1 = min(p[0] for p in line) - ON_ROUTE_M, max(p[0] for p in line) + ON_ROUTE_M
        y0, y1 = min(p[1] for p in line) - ON_ROUTE_M, max(p[1] for p in line) + ON_ROUTE_M
        hits = []
        for i, p in enumerate(sxy):
            if only is not None and i not in only:
                continue
            if not (x0 <= p[0] <= x1 and y0 <= p[1] <= y1):
                continue
            d, s = project(p, line, cum)
            if d <= ON_ROUTE_M:
                hits.append((s, i))
        seq, last = [], -1e9
        for s, i in sorted(hits):
            if seq and (seq[-1] == i or s - last < MIN_GAP_M):
                continue
            seq.append(i)
            last = s
        return seq

    out_routes = []
    stats = Counter()
    report = []
    for k in sorted(kpt, key=lambda k: (k[0], int(re.sub(r'\D', '', k[1]) or 0), k[1])):
        e = kpt[k]
        ref = e['refs'].most_common(1)[0][0]
        if k in osm and osm_ok(k):
            for r in osm[k]:
                out_routes.append([r[0], ref, r[2], r[3]])
            stats['з OSM'] += 1
            continue
        # Траса КП: найдовша форма кожного напрямку; обрізана (< 60 % іншої) — розвернута інша
        lines = {}
        diag = []
        for dirn, d in e['dirs'].items():
            for s_id in d['shapes']:
                sh = shapes.get(s_id, [])
                if len(sh) >= 2:
                    jumps = [dist(a, b) for a, b in zip(sh, sh[1:])]
                    diag.append(f'{dirn}:{len(sh)}т/{cumlen(sh)[-1] / 1000:.1f}км/макс{max(jumps):.0f}м/>400:{sum(j > 400 for j in jumps)}')
            cand = [shapes[s] for s in d['shapes'] if len(shapes.get(s, [])) >= 2
                    and max(dist(a, b) for a, b in zip(shapes[s], shapes[s][1:])) <= MAX_JUMP_M]
            if cand:
                lines[dirn] = max(cand, key=lambda l: cumlen(l)[-1])
        if not lines:
            if k in osm:                    # траса КП розірвана — лишаємо OSM, хоч він і розходиться з КП
                for r in osm[k]:
                    out_routes.append([r[0], ref, r[2], r[3]])
                stats['з OSM (траса КП розірвана)'] += 1
            else:
                stats['без траси'] += 1
            report.append(f'{k[0]} {ref}: траса КП розірвана, {"лишено OSM" if k in osm else "пропущено"} [{" ".join(diag[:4])}]')
            continue
        longest = max(cumlen(l)[-1] for l in lines.values())
        dirs = sorted(e['dirs'])
        made = 0
        for dirn in dirs:
            line = lines.get(dirn)
            if not line or cumlen(line)[-1] < 0.6 * longest:
                other = max(lines.values(), key=lambda l: cumlen(l)[-1])
                line = other[::-1] if len(dirs) > 1 else other
            # Напрямок траси — за порядком контрольних зупинок найдовшого рейсу
            trip = max(e['dirs'][dirn]['trips'], key=len)
            cum = cumlen(line)
            a = project(gstops[trip[0]][1], line, cum)[1]
            b = project(gstops[trip[-1]][1], line, cum)[1]
            if a > b:
                line = line[::-1]
            line = nets['tram' if k[0] == 'tram' else 'road'].match(line)
            seq = along(line, tram_stops if k[0] == 'tram' else None)
            if len(seq) < 2:
                continue
            out_routes.append([k[0], ref, stops[seq[-1]][0], seq])
            made += 1
        stats['за трасою КП' if made else 'не вийшло'] += 1
        report.append(f'[{" ".join(diag[:4])}] {k[0]} {ref} ({"; ".join(sorted(e["names"]))[:80]}): {"з OSM замінено" if k in osm else "новий"}, напрямків {made}, '
                      f'зупинок {[len(r[3]) for r in out_routes[-made:]] if made else 0}')

    kept = 0
    for r in base['routes']:
        k = (r[0], norm(r[1])) if r[0] in ('tram', 'trolley', 'bus') else None
        if k and k in kpt:
            continue                       # уже з КП
        if r[0] == 'bus' and re.sub(r'^А(?=\d)', '', norm(r[1])) in DEAD_OSM_BUS:
            stats['прибрано (автобуси OSM без КП і EasyWay або старі назви)'] += 1
            continue
        if r[0] == 'bus' and norm(r[1]) in OSM_BUS_IS_MINIBUS:
            r = ['minibus', *r[1:]]
        if (r[0] == 'tram' and norm(r[1]) in RETURNED_TRAMS) or (r[0] == 'trolley' and norm(r[1]) in KEEP_OSM_TROLLEY):
            out_routes.append(r)
            stats['трамваї з OSM, яких ще немає в розкладі КП'] += 1
            continue
        if r[0] in ('tram', 'trolley'):
            stats['прибрано (трамвай/тролейбус без рейсів КП)'] += 1
            continue
        if r[0] == 'minibus' and norm(r[1]) in DEAD_MINIBUS:
            stats['прибрано (маршрутки, яких немає в EasyWay)'] += 1
            continue
        out_routes.append(r)
        kept += 1
    stats['маршрутки й приміські з OSM'] = kept

    # Порядок зупинок з EasyWay (Linka, 2026-12-21: «Порядок зупинок з EasyWay»): для кожного
    # маршруту КП, що є в scripts/data/ew-route-stops.json, напрямки беремо з EasyWay; зупинку
    # EasyWay ставимо на найближчу зупинку OSM (≤ EW_SNAP_M, для трамваїв — трамвайну), інакше —
    # нова зупинка з назвою й місцем з EasyWay.
    if ew_path:
        ew = json.load(open(ew_path, encoding='utf-8'))
        tree_all = cKDTree(np.array(sxy))
        tram_idx = sorted(tram_stops)
        tree_tram = cKDTree(np.array([sxy[i] for i in tram_idx])) if tram_idx else None
        ew_map = {}

        def ew_stop(j, kind):
            key = (j, kind == 'tram')
            if key in ew_map:
                return ew_map[key]
            name, lon, lat = ew['stops'][j]
            p = xy(lat, lon)
            hit = None
            if kind == 'tram' and tree_tram is not None:
                d, i = tree_tram.query(p)
                if d <= EW_SNAP_M:
                    hit = tram_idx[i]
            if hit is None:
                d, i = tree_all.query(p)
                if d <= EW_SNAP_M:
                    hit = int(i)
                elif not name:
                    name = stops[int(i)][0]
            if hit is None:
                stops.append([clean(name), lon, lat])
                sxy.append(p)
                hit = len(stops) - 1
                stats['EasyWay: нових зупинок'] += 1
            ew_map[key] = hit
            return hit

        refs = {}
        for r in out_routes:
            if r[0] in ('tram', 'trolley', 'bus'):
                refs.setdefault((r[0], norm(r[1])), r[1])
        ew_routes = defaultdict(list)
        for kind, rn, ri, d, seq in ew['routes']:
            ew_routes[(kind, norm(rn))].append((ri, d, seq))
        for k, lst in ew_routes.items():
            if k not in refs and k not in EW_ADD:
                report.append(f'EasyWay {k[0]} {k[1]}: немає в нашому списку, пропущено')
                continue
            ref = refs.get(k, k[1])
            out_routes[:] = [r for r in out_routes if not (r[0] == k[0] and norm(r[1]) == k[1])]
            for ri, d, seq in sorted(lst):
                st, names = [], []
                for j in seq:
                    i = ew_stop(j, k[0])
                    if not st or st[-1] != i:
                        st.append(i)
                        names.append(ew['stops'][j][0] or stops[i][0])
                # Кінцева — назва з EasyWay (або зупинки OSM); «На вимогу», «Технічна зупинка», «№189» — не кінцева
                to = next((n for n in reversed(names) if not GENERIC_STOP.match(n)), names[-1])
                if len(st) >= 2:
                    out_routes.append([k[0], ref, clean(to), st])
            stats['EasyWay: маршрутів з порядком зупинок'] += 1

    # Трамвай в один бік обрізаний (OSM: 8, 33, 35 — 4–5 зупинок замість 15–29; EasyWay
    # 2026-12-21: в обидва боки ті самі зупинки) — дзеркало повного напрямку
    by_tram = defaultdict(list)
    for r in out_routes:
        if r[0] == 'tram':
            by_tram[norm(r[1])].append(r)
    for rs in by_tram.values():
        if len(rs) != 2:
            continue
        full, short = sorted(rs, key=lambda r: -len(r[3]))
        if len(short[3]) < SHORT_DIR * len(full[3]):
            short[3] = full[3][::-1]
            short[2] = stops[short[3][-1]][0]
            stats['трамвай: обрізаний напрямок віддзеркалено'] += 1

    # Трамвай 5: напрямок, де пропущені станції швидкісної лінії, — дзеркало повного напрямку.
    # Трамвай 4 — ділянка швидкісної лінії трамвая 5 між TRAM4_ENDS, в обидва боки.
    t5 = [r for r in out_routes if r[0] == 'tram' and norm(r[1]) == '5']
    if len(t5) == 2 and not any(r[0] == 'tram' and norm(r[1]) == '4' for r in out_routes):
        full, short = sorted(t5, key=lambda r: -len(r[3]))
        names = [stops[i][0] for i in full[3]]
        if all(n in names for n in TRAM4_ENDS) and len(short[3]) < len(full[3]):
            short[3] = full[3][::-1]
            short[2] = stops[short[3][-1]][0]
            stats['трамвай 5: напрямок віддзеркалено'] += 1
        if all(n in names for n in TRAM4_ENDS):
            a_, b_ = (len(names) - 1 - names[::-1].index(TRAM4_ENDS[0]), len(names) - 1 - names[::-1].index(TRAM4_ENDS[1]))
            lo, hi = min(a_, b_), max(a_, b_)
            seg = full[3][lo:hi + 1]
            if 2 <= len(seg) <= 10:
                out_routes.append(['tram', '4', stops[seg[-1]][0], seg])
                out_routes.append(['tram', '4', stops[seg[0]][0], seg[::-1]])
                stats['трамвай 4 з ділянки трамвая 5'] += 1

    # Кінцева без назви (у OSM не заповнено) — назва останньої зупинки, щоб не було «у бік »
    for r in out_routes:
        if not (r[2] or '').strip():
            r[2] = stops[r[3][-1]][0]
            stats['кінцева з останньої зупинки'] += 1

    # Лише зупинки, через які йде хоч один маршрут; індекси — заново
    used = sorted({i for r in out_routes for i in r[3]})
    remap = {old: new for new, old in enumerate(used)}
    gs = json.load(open(out_path, encoding='utf-8'))
    old_near = {(s[0], s[1], s[2]): s[3] for s in gs['stops']}
    gs['stops'] = [[stops[i][0], stops[i][1], stops[i][2], old_near.get(tuple(stops[i]), [])] for i in used]
    gs['routes'] = [[r[0], r[1], r[2], [remap[i] for i in r[3]]] for r in out_routes]
    gs['source'] = ('Маршрути трамваїв, тролейбусів і автобусів КП — розклад Київпастрансу (GTFS, CC BY 4.0); '
                    'зупинки, маршрутки й приміські — © OpenStreetMap contributors')
    json.dump(gs, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print('маршрути:', dict(stats), 'усього', len(gs['routes']), 'зупинок', len(gs['stops']))
    print('\n'.join(report))


if __name__ == '__main__':
    main(*sys.argv[1:6])
