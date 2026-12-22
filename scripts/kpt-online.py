"""Маршрути й зупинки з «Транспорт online» Київпастрансу (online.kpt.kyiv.ua) — для звірки з міським ГІС.

    python scripts/kpt-online.py research/pt-evidence/kpt-online.json.gz

Пише [{id, type, number, info, path{forward,backward}, stops[{stop{id,name,lat,lng}, dir, pos}]}].
"""
import gzip
import json
import sys
import time
import urllib.error
import urllib.request

UA = 'KyivMetroGO/1.0 (+https://github.com/4223843-create/KyivMetroGO)'
B = 'https://online.kpt.kyiv.ua/api/route/'


def get(url):
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            # 403 — сервер не хоче автоматичних запитів: не наполягаємо
            if e.code in (401, 403, 429):
                raise SystemExit(f'{url}: {e.code}, припиняю')
            print('повтор', url, e)
        except Exception as e:
            print('повтор', url, e)
        time.sleep(10)
    raise SystemExit(f'{url}: не відповідає')


routes = get(B + 'list')
out = []
for r in routes:
    out.append(get(f'{B}view?id={r["id"]}'))
    time.sleep(0.4)
with gzip.open(sys.argv[1], 'wt', encoding='utf-8', compresslevel=9) as f:
    json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
print('маршрутів', len(out), 'зупинок у маршрутах', sum(len(r['stops']) for r in out))
