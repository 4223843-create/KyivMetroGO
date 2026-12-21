import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isExitOpen, openExitFor } from '../src/domain/openExits.js';
import { groundOptions } from '../src/domain/groundTrip.js';
import { streetExits } from '../src/domain/travelTime.js';

const stations = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8').replace(/^\uFEFF/, '')).stations;
const st = slug => stations.find(s => s.slug === slug);

// Вигаданий каталог: вихід 2 закритий сам, вестибюль B закритий, C прихований
const s = {
  exits_catalog: {
    A: { exit_numbers: [{ num: '1', coordinates: [30.5, 50.45] }, { num: '2', coordinates: [30.501, 50.45], temporarily_closed: true }] },
    B: { vestibule_closed: true, exit_numbers: [{ num: '3', coordinates: [30.51, 50.45] }] },
    C: { hidden: true, exit_numbers: [{ num: '4', coordinates: [30.52, 50.45] }] },
  },
};

test('isExitOpen: закритий вихід, закритий і прихований вестибюль', () => {
  assert.equal(isExitOpen(s, '1'), true);
  assert.equal(isExitOpen(s, '2'), false);
  assert.equal(isExitOpen(s, '3'), false);
  assert.equal(isExitOpen(s, '4'), false);
  assert.equal(isExitOpen(s, '9'), true);   // невідомий — не вважаємо закритим
  // «вже працює» у людини — вестибюль B відкритий
  assert.equal(isExitOpen(s, '3', () => false), true);
});

test('openExitFor: закритий вихід замінено найближчим відкритим, відстань довша', () => {
  assert.deepEqual(openExitFor(s, '1', 300), { num: '1', m: 300 });
  const r = openExitFor(s, '2', 300);
  assert.equal(r.num, '1');
  assert.ok(r.m > 300 && r.m < 300 + 200, String(r.m));
  assert.equal(openExitFor(s, '3', 300).num, '1');
  const none = { exits_catalog: { B: s.exits_catalog.B } };
  assert.equal(openExitFor(none, '3', 300), null);
});

test('Лук\'янівська: вихід 2 тимчасово не працює — його не пропонуємо', () => {
  const luk = st('G.Lukianivska');
  assert.equal(isExitOpen(luk, '2'), false);
  assert.ok(!streetExits(luk).includes('2'));
  assert.notEqual(openExitFor(luk, '2', 100)?.num, '2');
});

test('маршрут до зупинки не веде до закритого виходу', () => {
  const raw = JSON.parse(readFileSync(new URL('../public/ground-stops.json', import.meta.url), 'utf8'));
  const data = { stops: raw.stops.map(([name, lon, lat, near]) => ({ name, lon, lat, near })), routes: raw.routes };
  const bySlug = Object.fromEntries(stations.map(x => [x.slug, x]));
  const openExit = (slug, num, m) => (bySlug[slug] ? openExitFor(bySlug[slug], num, m) : null);
  // Біля закритого виходу — справжня зупинка (з даних) і вигадана поруч з виходом 2 Лук'янівської
  const luk2 = [30.4625, 50.4617];
  data.stops.push({ name: 'тест', lon: luk2[0], lat: luk2[1], near: [['G.Lukianivska', '2', 20]] });
  data.stops.forEach((stop, i) => {
    if (!(stop.near || []).some(([slug, num]) => bySlug[slug] && !isExitOpen(bySlug[slug], num))) return;
    const opts = groundOptions(data, i, { openExit });
    for (const o of opts) {
      assert.ok(isExitOpen(bySlug[o.slug], o.exit), `${stop.name}: ${o.slug} вихід ${o.exit}`);
    }
    if (stop.name === 'тест') assert.ok(opts.some(o => o.slug === 'G.Lukianivska' && o.exit !== '2'), JSON.stringify(opts));
  });
});
