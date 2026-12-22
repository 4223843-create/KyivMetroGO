#!/usr/bin/env python3
"""Латка public/addresses.json, поки міський ГІС недоступний і повний перерахунок
(scripts/build-addresses.py) неможливий (Linka 2026-12-22).

Будинки, у яких серед трьох найближчих станцій стоїть закритий вихід, отримують
справжню пішу відстань до найближчого ВІДКРИТОГО виходу тієї ж станції
(research/closed-exit-walks.json, scripts/closed-exit-walks.py); станції
пересортовуються за відстанню. Рядки вулиць (parts) з закритим виходом
перераховуються з виправлених будинків. Що лишилось без координат — застосунок
і далі підміняє на льоту (src/domain/openExits.js).

  python scripts/patch-closed-exits.py public/addresses.json research/closed-exit-walks.json [--no-approx]
"""
import json, sys, time
from collections import defaultdict


def main(addr_path, walks_path, *flags):
    use_approx = '--no-approx' not in flags
    A = json.load(open(addr_path, encoding='utf-8'))
    walks = json.load(open(walks_path, encoding='utf-8'))
    idx = {tuple(e): i for i, e in enumerate(A['exits'])}

    def exit_idx(slug, num):
        if (slug, num) not in idx:
            idx[(slug, num)] = len(A['exits'])
            A['exits'].append([slug, num])
        return idx[(slug, num)]

    by_house = defaultdict(dict)
    for w in walks:
        if w.get('from') and not use_approx:
            continue
        by_house[w['si']][w['hi']] = w['walks']

    fixed = approx = 0
    touched_streets = set()
    replaced = set()            # індекси закритих виходів, які замінили
    for si, houses in by_house.items():
        row = A['streets'][si]
        items = row[2].split('|')
        for hi, ws in houses.items():
            p = items[hi].split(' ')
            near = [(int(p[i]), int(p[i + 1])) for i in range(1, len(p) - 1, 2)]
            new = []
            for e, d in near:
                slug = A['exits'][e][0]
                if slug in ws:
                    num, m = min(ws[slug].items(), key=lambda t: t[1])
                    if A['exits'][e][1] not in ws[slug]:
                        replaced.add(e)
                    new.append((exit_idx(slug, num), round(m / 10)))
                else:
                    new.append((e, d))
            new.sort(key=lambda t: t[1])
            items[hi] = ' '.join([p[0]] + [f'{e} {d}' for e, d in new])
            fixed += 1
        row[2] = '|'.join(items)
        touched_streets.add(si)
    approx = sum(1 for w in walks if w.get('from')) if use_approx else 0

    # Рядки вулиці: станція → найкоротший вихід серед будинків, де вона перша
    parts_fixed = 0
    for si in touched_streets:
        row = A['streets'][si]
        if len(row) < 4 or not row[3]:
            continue
        best = {}
        for h in row[2].split('|'):
            p = h.split(' ')
            if len(p) < 3:
                continue
            e, d = int(p[1]), int(p[2])
            if e in replaced:
                continue
            slug = A['exits'][e][0]
            if slug not in best or d < best[slug][1]:
                best[slug] = (e, d)
        parts = row[3].split('|')
        for k, part in enumerate(parts):
            q = part.split(' ')
            slug = A['exits'][int(q[0])][0]
            if int(q[0]) in replaced and slug in best:
                q[0], q[1] = str(best[slug][0]), str(best[slug][1])
                parts[k] = ' '.join(q)
                parts_fixed += 1
        row[3] = '|'.join(parts)

    A['version'] = int(time.strftime('%Y%m%d'))
    with open(addr_path, 'w', encoding='utf-8') as f:
        json.dump(A, f, ensure_ascii=False, separators=(',', ':'))
    print(f'будинків виправлено: {fixed} (з них за сусіднім будинком: {approx}); рядків вулиць: {parts_fixed}')


if __name__ == '__main__':
    main(*sys.argv[1:])
