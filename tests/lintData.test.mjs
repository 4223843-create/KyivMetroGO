// Суворіша перевірка даних (npm run validate:data): типові помилки ручної правки.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lintStationsData, lintGroundStops, closedExitLinks, alertBusDrift, isFutureVersion } from '../scripts/lib/lintData.mjs';
import { validateStationsData } from '../src/data/validateStations.js';
import { parseDoorValues } from '../src/features/feedback/fbUtils.js';

const read = name => JSON.parse(readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const base = read('stations.json');
const ground = read('ground-stops.json');
const clone = o => JSON.parse(JSON.stringify(o));

const firstExit = d => Object.values(d.stations[0].exits_catalog)[0].exit_numbers[0];
const exitOf = (d, slug, vest) => { const c = d.stations.find(s => s.slug === slug).exits_catalog; return (vest ? c[vest] : Object.values(c)[0]).exit_numbers[0]; };
const firstPos = d => d.stations.find(s => s.directions?.[0]?.exits?.[0]?.positions?.length).directions[0].exits[0].positions[0];
const firstStop = d => d.stations.find(s => s.connections?.stops?.length).connections.stops[0];
const renameKey = (o, from, to) => { assert.ok(from in o, from); o[to] = o[from]; delete o[from]; };
const allErrors = d => [...validateStationsData(d), ...lintStationsData(d)];

test('поточні дані проходять суворішу перевірку', () => {
  assert.deepEqual(allErrors(base), []);
  assert.deepEqual(lintGroundStops(ground, base), []);
});

const broken = {
  'переставлені координати': d => { const e = firstExit(d); e.coordinates = [e.coordinates[1], e.coordinates[0]]; },
  'координати поза Києвом': d => { firstExit(d).coordinates = [24.03, 49.84]; },
  'станція без escalator': d => { delete d.stations[0].escalator; },
  'сходи там, де escalator: true': d => { d.stations.find(s => s.slug === 'R.Sviatoshyn').escalator = true; },
  'lift_then_stairs без ліфта': d => { d.stations.find(s => s.slug === 'R.Livoberezhna').lift_then_stairs = true; },
  'escalator_note без ескалатора': d => { d.stations.find(s => s.slug === 'R.Sviatoshyn').escalator_note = 'лише до платформи'; },
  'stairs без ескалатора': d => { d.stations.find(s => s.slug === 'R.Sviatoshyn').stairs = true; },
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
  'неіснуючий вихід зупинки': d => { firstStop(d).exit = '99'; },
  'зупинка без виходу': d => { delete firstStop(d).exit; },
  'одруківка в access': d => { firstExit(d).access = 'hoits'; },
  'ліфт на вулицю там, де після ліфта сходи': d => { exitOf(d, 'G.Vyrlytsia').access = 'lift'; },
  'ліфт на вулицю на станції без ліфта': d => { exitOf(d, 'R.Nyvky').access = 'lift'; },
  'lift_exits_incomplete без жодного виходу з ліфтом': d => { d.stations.find(s => s.slug === 'G.Vyrlytsia').lift_exits_incomplete = true; },
  'той самий вихід у двох вестибюлях позначено по-різному': d => { delete exitOf(d, 'B.Ipodrom', '227').access; },
  'одруківка в кінцевій розкладу': d => { renameKey(d.stations[1].schedule.trains, 'Лісова', 'Лісвоа'); },
  'кінцева іншої лінії': d => { renameKey(d.stations[1].schedule.trains, 'Лісова', 'Теремки'); },
  'одруківка в кінцевій інтервалів': d => { renameKey(d.line_intervals.red[3].holiday, 'Лісова', 'Лисова'); },
  'кінцева з іншої літери': d => { renameKey(d.line_intervals.green[3].weekday, 'Червоний хутір', 'Червоний Хутір'); },
  'останній поїзд раніше за перший': d => { const t = Object.values(d.stations[1].schedule.trains)[0]; [t.first, t.last] = [t.last, t.first]; },
  'закриття раніше за відкриття': d => { const s = d.stations[1].schedule; [s.open, s.close] = [s.close, s.open]; },
  'порожній positions': d => { d.stations.find(s => s.directions?.[0]?.exits?.length).directions[0].exits[0].positions = []; },
  'немає positions': d => { delete d.stations.find(s => s.directions?.[0]?.exits?.length).directions[0].exits[0].positions; },
  'version з далекого майбутнього': d => { d.version = 20991201; },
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
  'порожні інтервали': g => { g.intervals = {}; },
  'немає інтервалів': g => { delete g.intervals; },
  'інтервали масивом': g => { g.intervals = []; },
  'інтервал рядком': g => { Object.values(g.intervals)[0][0] = '21'; },
  'від\'ємний інтервал': g => { Object.values(g.intervals)[0][1] = -5; },
  'три інтервали замість чотирьох': g => { Object.values(g.intervals)[0].pop(); },
  'інтервали неіснуючого маршруту': g => { g.intervals['bus|9999'] = [10, 10, 10, 10]; },
  'немає годин': g => { delete g.hours; },
  'години лише кількох напрямків': g => { g.hours = Object.fromEntries(Object.entries(g.hours).slice(0, 5)); },
  'години неіснуючого напрямку': g => { g.hours['bus|1М|Нікуди'] = [59, [345, 1340]]; },
  'останній рейс раніше за перший': g => { Object.values(g.hours)[0][1] = [1340, 345]; },
  'перший рейс без останнього': g => { Object.values(g.hours)[0][1] = [345]; },
  'години рядками': g => { Object.values(g.hours)[0][1] = ['05:45', '22:20']; },
  'не їздить ніколи': g => { const h = Object.values(g.hours)[0]; h[1] = []; h[2] = []; },
  'рейс без тривалості': g => { Object.values(g.hours)[0][0] = 0; },
  'version рядком': g => { g.version = String(g.version); },
};

for (const [name, mutate] of Object.entries(brokenGround)) {
  test(`ground-stops.json: ловить «${name}»`, () => {
    const g = clone(ground);
    mutate(g);
    assert.ok(lintGroundStops(g, base).length > 0, name);
  });
}

test('version: лічильник за місяць, а не дата; з майбутнього — помилка', () => {
  const now = new Date('2026-12-23T10:00:00Z');
  for (const v of [20261278, 20261300, 20270101]) assert.equal(isFutureVersion(v, now), false, String(v));
  for (const v of [20270200, 20271201, 20621223]) assert.equal(isFutureVersion(v, now), true, String(v));
});

test('години 1М на час тривоги — як у розкладі; розклад змінився — попередження', () => {
  assert.deepEqual(alertBusDrift(base, ground), []);
  const g = clone(ground);
  g.hours['bus|1М|ст. м. «Лісова»'][1] = [350, 1290];
  assert.deepEqual(alertBusDrift(base, g), ['1М, weekday: у stations.json 05:50–21:06, у розкладі 05:50–21:30']);
  assert.deepEqual(lintGroundStops(g, base), []);
});

test('зупинки біля закритого виходу — попередження, а не помилка', () => {
  assert.deepEqual(closedExitLinks(ground, base), []);
  const d = clone(base);
  const [slug, num] = nearMetro(ground)[3][0];
  for (const g of Object.values(d.stations.find(s => s.slug === slug).exits_catalog)) {
    for (const e of g.exit_numbers || []) if (String(e.num) === String(num)) e.temporarily_closed = true;
  }
  assert.equal(closedExitLinks(ground, d).length, 1);
  assert.deepEqual(lintGroundStops(ground, d), []);
});

test('форма правок розуміє «1–2» через тире як «1-2»', () => {
  assert.deepEqual(parseDoorValues('3', '1–2'), parseDoorValues('3', '1-2'));
});
