#!/usr/bin/env python3
"""Повна копія публічних шарів міського ГІС (gis.kyivcity.gov.ua) у gzip-файли.

Кожен шар/таблиця FeatureServer → <out>/<папка>__<сервіс>/<id>-<назва>.geojson.gz
(таблиці без геометрії — .json.gz). Сервіси, які є лише як MapServer, теж
вивантажуються. Записи беруться за objectid шматками, тож обмеження
maxRecordCount не заважає.
Запуск: python scripts/gis-dump.py OUT_DIR
"""
import gzip, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = 'https://gis.kyivcity.gov.ua/server/rest/services'
UA = 'KyivMetroGO/1.0 (+https://github.com/4223843-create/KyivMetroGO)'
SKIP_FOLDERS = {'System', 'Utilities'}


def get(url, data=None, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode() if data else None,
                                         headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                j = json.load(r)
            if isinstance(j, dict) and 'error' in j:
                raise RuntimeError(j['error'])
            return j
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            print(f'  retry {url}: {e}', file=sys.stderr)
            time.sleep(5 * (i + 1))


def safe(s):
    return re.sub(r'[^\w.-]+', '_', s).strip('_')[:80]


def pick_fields(base, lid, oid, fields):
    """'*', а якщо сервер на ньому падає — усі поля, крім обчислюваних Shape__*.

    У шарах «Вулиці» і «Будівлі» сервісу «Адреси» запит полів Shape__Length і
    Shape__Area дає помилку 400, а з ними й outFields=*. Це лише довжина й
    площа, їх можна порахувати з геометрії.
    """
    q = {'objectIds': str(oid), 'returnGeometry': 'false', 'f': 'json'}
    try:
        get(f'{base}/{lid}/query', dict(q, outFields='*'), tries=2)
        return '*'
    except Exception:  # noqa: BLE001
        names = ','.join(f['name'] for f in fields if not f['name'].lower().startswith('shape'))
        get(f'{base}/{lid}/query', dict(q, outFields=names))
        print(f'  шар {lid}: без полів Shape__*', flush=True)
        return names


def dump_layer(base, lid, name, has_geom, outdir, fields):
    ids = get(f'{base}/{lid}/query', {'where': '1=1', 'returnIdsOnly': 'true', 'f': 'json'})
    oids = sorted(ids.get('objectIds') or [])
    oidf = ids.get('objectIdFieldName', 'objectid')
    fmt = 'geojson' if has_geom else 'json'
    feats, meta = [], None
    out_fields = pick_fields(base, lid, oids[0], fields) if oids else '*'
    for i in range(0, len(oids), 500):
        chunk = oids[i:i + 500]
        q = {'objectIds': ','.join(map(str, chunk)), 'outFields': out_fields, 'f': fmt}
        if has_geom:
            q['outSR'] = '4326'
        else:
            q['returnGeometry'] = 'false'
        j = get(f'{base}/{lid}/query', q)
        feats += j.get('features', [])
        if meta is None:
            meta = {k: v for k, v in j.items() if k != 'features'}
    if len(feats) != len(oids):
        raise RuntimeError(f'неповний шар: {len(feats)} з {len(oids)}')
    doc = dict(meta or {}, features=feats)
    if has_geom:
        doc['type'] = 'FeatureCollection'
    fn = os.path.join(outdir, f'{lid}-{safe(name)}.{"geojson" if has_geom else "json"}.gz')
    with gzip.open(fn, 'wt', encoding='utf-8') as f:
        json.dump(doc, f, ensure_ascii=False)
    return len(feats)


def main(out):
    root = get(f'{ROOT}?f=json')
    services = list(root.get('services', []))
    for folder in root.get('folders', []):
        if folder in SKIP_FOLDERS:
            continue
        services += get(f'{ROOT}/{urllib.parse.quote(folder)}?f=json').get('services', [])
    by_name = {}
    for s in services:
        by_name.setdefault(s['name'], set()).add(s['type'])
    report = []
    for name, types in sorted(by_name.items()):
        typ = 'FeatureServer' if 'FeatureServer' in types else 'MapServer' if 'MapServer' in types else None
        if not typ:
            continue
        base = f'{ROOT}/{urllib.parse.quote(name)}/{typ}'
        info = get(f'{base}?f=json')
        outdir = os.path.join(out, safe(name.replace('/', '__')))
        os.makedirs(outdir, exist_ok=True)
        with open(os.path.join(outdir, '_service.json'), 'w', encoding='utf-8') as f:
            json.dump(info, f, ensure_ascii=False, indent=1)
        for lay in info.get('layers', []) + info.get('tables', []):
            if lay.get('subLayerIds'):
                continue
            li = get(f'{base}/{lay["id"]}?f=json')
            if li.get('type') not in ('Feature Layer', 'Table'):
                continue
            has_geom = li.get('type') == 'Feature Layer'
            try:
                n = dump_layer(base, lay['id'], lay['name'], has_geom, outdir, li.get('fields') or [])
                report.append(f'{name}\t{typ}\t{lay["id"]}\t{lay["name"]}\t{n}')
                print(report[-1], flush=True)
            except Exception as e:  # noqa: BLE001
                report.append(f'{name}\t{typ}\t{lay["id"]}\t{lay["name"]}\tERROR {e}')
                print(report[-1], file=sys.stderr, flush=True)
    with open(os.path.join(out, 'README.tsv'), 'w', encoding='utf-8') as f:
        f.write('сервіс\tтип\tid\tшар\tзаписів\n' + '\n'.join(report) + '\n')
    # Неповна копія не має замінити попередню чернетку релізу
    if any('\tERROR ' in r for r in report):
        sys.exit('Є шари, які не вивантажились')


if __name__ == '__main__':
    main(sys.argv[1])
