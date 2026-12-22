// Суворіша перевірка даних (npm run validate:data): типові помилки ручної правки.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lintStationsData, lintGroundStops } from '../scripts/lib/lintData.mjs';
import { validateStationsData } from '../src/data/validateStations.js';
import { parseDoorValues } from '../src/features/feedback/fbUtils.js';

const read = name => JSON.parse(readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const base = read('stations.json');
const ground = read('ground-stops.json');
const clone = o => JSON.parse(JSON.stringify(o));

const firstExit = d => Object.values(d.stations[0].exits_catalog)[0].exit_numbers[0];
const firstPos = d => d.stations.find(s => s.directions?.[0]?.exits?.[0]?.positions?.length).directions[0].exits[0].positions[0];
const allErrors = d => [...validateStationsData(d), ...lintStationsData(d)];

test('поточні дані проходять суворішу перевірку', () => {
  assert.deepEqual(allErrors(base), []);
  assert.deepEqual(lintGroundStops(ground, base), []);
});

const broken = {
  'переставлені координати': d => { const e = firstExit(d); e.coordinates = [e.coordinates[1], e.coordinates[0]]; },
  'координати поза Києвом': d => { firstExit(d).coordinates = [24.03, 49.84]; },
  'вагон 7': d => { firstPos(d).wagon = '7'; },
  'вагон 0': d => { firstPos(d).wagon = '0'; },
  'двері 5': d => { firstPos(d).doors = '5'; },
  'двері «1–2» через тире': d => { firstPos(d).doors = '1–2'; },
  'двері «1-5»': d => { firstPos(d).doors = '1-5'; },
  'version рядком': d => { d.version = String(d.version); },
  'тег у тексті виходу': d => { firstExit(d).text += '<b>'; },
  'зайвий <br>': d => { firstExit(d).text += '<br>'; },
  'пробіл у кінці тексту': d => { firstExit(d).text += ' '; },
  'повтор номера у вестибюлі': d => { const g = Object.values(d.stations[0].exits_catalog)[0]; g.exit_numbers.push(clone(g.exit_numbers[0])); },
  'номер виходу не число': d => { firstExit(d).num = 'вихід 1'; },
  'повтор напрямку': d => { const s = d.stations.find(x => x.directions?.length); s.directions.push(clone(s.directions[0])); },
  'transfer_to на невідому станцію': d => { firstExit(d).transfer_to = 'R.Nemaie'; },
  'version не 8 цифр': d => { d.version = 2026122; },
  'вихід напрямку не з каталогу': d => { const s = d.stations.find(x => x.directions?.[0]?.exits?.length); s.directions[0].exits[0].id = 'нема'; },
  'id позиції повторюється': d => { const s = d.stations.find(x => x.directions?.[0]?.exits?.[0]?.positions?.length > 1); const ps = s.directions[0].exits[0].positions; ps[1].id = ps[0].id; },
  'невідома лінія': d => { d.stations[0].line = 'yellow'; },
  'вагон словами': d => { firstPos(d).wagon = 'перший'; },
};

for (const [name, mutate] of Object.entries(broken)) {
  test(`stations.json: ловить «${name}»`, () => {
    const d = clone(base);
    mutate(d);
    assert.ok(allErrors(d).length > 0, name);
  });
}

const nearMetro = g => g.stops.find(s => s[3].length);
const brokenGround = {
  'near на невідому станцію': g => { nearMetro(g)[3][0][0] = 'R.Nemaie'; },
  'near на неіснуючий вихід': g => { nearMetro(g)[3][0][1] = '99'; },
  'переставлені координати зупинки': g => { const s = g.stops[0]; [s[1], s[2]] = [s[2], s[1]]; },
  'індекс зупинки в маршруті поза списком': g => { g.routes[0][3].push(g.stops.length + 5); },
  'невідомий вид транспорту': g => { g.routes[0][0] = 'ship'; },
  'порожній список зупинок': g => { g.stops = []; },
};

for (const [name, mutate] of Object.entries(brokenGround)) {
  test(`ground-stops.json: ловить «${name}»`, () => {
    const g = clone(ground);
    mutate(g);
    assert.ok(lintGroundStops(g, base).length > 0, name);
  });
}

test('форма правок розуміє «1–2» через тире як «1-2»', () => {
  assert.deepEqual(parseDoorValues('3', '1–2'), parseDoorValues('3', '1-2'));
});
