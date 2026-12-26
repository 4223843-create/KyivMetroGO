import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { idleRoute, idleText } from '../src/domain/idleRoutes.js';
import { mergeTwinStops } from '../src/domain/groundTrip.js';
import { normalizeSearchText } from '../src/data/exitSearch.js';

// Зупинка біля метро рівно посередині: до неї від кінцевої 10 хв із 20
const stop = (name, lon, near = []) => ({ name, lon, lat: 50.45, near });
const data = {
  stops: [stop('Початок', 30.50), stop('Ст. м. «Площа»', 30.51, [['X', '1', 40]]), stop('Кінець', 30.52)],
  routes: [
    ['bus', '1', 'Кінець', [0, 1, 2]],
    ['bus', '1', 'Початок', [2, 1, 0]],
    ['tram', '16', 'Кінець', [0, 1, 2]],
    ['bus', '7', 'Кінець', [0, 1, 2]],
  ],
  hours: {
    'bus|1|Кінець':   [20, [360, 1320]],                  // біля метро 06:10–22:10
    'bus|1|Початок':  [20, [360, 1400]],                  // до 23:30
    'tram|16|Кінець': [20, [360, 540, 960, 1300], []],    // години пік, у вихідні не ходить
  },
};
/** 21.12.2026 — понеділок, 26-те — субота. */
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);
const idle = (route, now) => idleRoute(data, 'X', { stop: 'Ст. м. «Площа»', ...route }, now, normalizeSearchText);
const text = (route, now) => { const i = idle(route, now); return i && idleText(i, now); };
const BUS = { kind: 'bus', ref: '1', ends: ['Кінець'] };

test('маршрут позначаємо поза його годинами, а за чверть години до першого рейсу — вже ні', () => {
  assert.equal(text(BUS, at(21, 12)), null);
  assert.equal(text(BUS, at(21, 22, 45)), 'перший ~06:10');
  assert.equal(text(BUS, at(22, 2, 30)), 'перший ~06:10');
  assert.equal(text(BUS, at(22, 5, 50)), 'перший ~06:10');
  assert.equal(text(BUS, at(22, 5, 58)), null);
});

test('напрямки рахуємо окремо; кінцева невідома — ходить, якщо ходить хоч в один бік', () => {
  assert.equal(text({ ...BUS, ends: ['Початок'] }, at(21, 22, 45)), null);
  assert.equal(text({ ...BUS, ends: undefined }, at(21, 22, 45)), null);
  assert.equal(text({ ...BUS, ends: undefined }, at(21, 23, 50)), 'перший ~06:10');
  assert.equal(text({ ...BUS, ends: undefined, stop: undefined }, at(21, 23, 50)), 'перший ~06:10');
});

test('перерва вдень — «наступний», у вихідні не ходить — день першого рейсу', () => {
  const tram = { kind: 'tram', ref: '16', ends: ['Кінець'] };
  assert.equal(text(tram, at(21, 8)), null);
  assert.equal(text(tram, at(21, 12)), 'наступний ~16:10');
  assert.equal(text(tram, at(26, 12)), 'перший у понеділок ~06:10');
  assert.equal(text(tram, at(27, 12)), 'перший ~06:10');
});

test('розкладу немає — позначаємо лише вночі, коли ходять тільки нічні автобуси', () => {
  const bus = { kind: 'bus', ref: '7' };
  assert.equal(text(bus, at(21, 12)), null);
  assert.equal(text(bus, at(21, 23)), null);
  assert.equal(text(bus, at(22, 2, 30)), 'розкладу немає');
  assert.equal(text({ kind: 'bus', ref: '99' }, at(22, 2, 30)), null, 'маршруту немає в даних');
  assert.equal(text({ ...BUS, stop: 'Інша зупинка' }, at(22, 2, 30)), null, 'зупинки немає в даних');
});

test('картки станцій: удень ходить більшість маршрутів біля виходів, уночі — меншість', () => {
  const raw = JSON.parse(readFileSync(new URL('../public/ground-stops.json', import.meta.url), 'utf8'));
  const city = {
    ...mergeTwinStops(raw.stops.map(([name, lon, lat, near]) => ({ name, lon, lat, near })), raw.routes, normalizeSearchText),
    intervals: raw.intervals, hours: raw.hours,
  };
  const { stations } = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8'));
  const share = now => {
    let all = 0, off = 0;
    for (const s of stations) {
      for (const st of s.connections?.stops ?? []) {
        for (const [kind, refs] of Object.entries(st.routes).filter(([k]) => k !== 'minibus')) {
          for (const ref of refs) {
            all++;
            if (idleRoute(city, s.slug, { kind, ref, ends: st.towards?.[kind]?.[ref], stop: st.name }, now, normalizeSearchText)) off++;
          }
        }
      }
    }
    return off / all;
  };
  assert.ok(share(at(21, 12)) < 0.2, `опівдні: ${share(at(21, 12))}`);
  assert.ok(share(at(22, 2, 30)) > 0.8, `о 02:30: ${share(at(22, 2, 30))}`);
});
