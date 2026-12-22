import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groundOptions, mergeTwinStops, BOARD_MAX_M } from '../src/domain/groundTrip.js';
import { normalizeSearchText } from '../src/data/exitSearch.js';

// Як у застосунку (stopSearch.js): два боки вулиці — одна зупинка
const raw = JSON.parse(readFileSync(new URL('../public/ground-stops.json', import.meta.url), 'utf8'));
const data = mergeTwinStops(raw.stops.map(([name, lon, lat, near]) => ({ name, lon, lat, near })), raw.routes, normalizeSearchText);
const idx = name => data.stops.findIndex(s => s.name === name);

test('до вул. Лондонської — тролейбусом від метро, у правильний бік', () => {
  const dest = idx('вул. Лондонська');
  assert.ok(dest >= 0);
  const opts = groundOptions(data, dest);
  assert.ok(opts.length > 0);
  for (const o of opts.filter(o => o.ride)) {
    const seq = data.routes.find(r => r[0] === o.ride.kind && r[1] === o.ride.ref && r[3].indexOf(dest) > r[3].indexOf(o.ride.board) && r[3].includes(o.ride.board));
    assert.ok(seq, `посадка ${o.ride.ref} раніше за зупинку призначення`);
    assert.ok(o.walkM <= BOARD_MAX_M);
  }
  assert.ok(opts.some(o => o.ride?.kind === 'trolley' && ['30', '22К', '42'].includes(o.ride.ref)), JSON.stringify(opts.slice(0, 5)));
});

test('нічні маршрути вдень не пропонуємо', () => {
  for (let d = 0; d < data.stops.length; d += 37) {
    assert.ok(!groundOptions(data, d).some(o => /Н$/.test(o.ride?.ref || '')));
  }
});

test('закриту станцію не пропонуємо', () => {
  const dest = idx('вул. Лондонська');
  const opts = groundOptions(data, dest, { isOpen: slug => slug !== 'R.Shuliavska' });
  assert.ok(!opts.some(o => o.slug === 'R.Shuliavska'));
});

test('від зупинки до метро — у правильний бік, вихід близько до зупинки висадки', async () => {
  const { groundOptionsFrom } = await import('../src/domain/groundTrip.js');
  const origin = idx('вул. Лондонська');
  const opts = groundOptionsFrom(data, origin);
  assert.ok(opts.length > 0);
  for (const o of opts.filter(o => o.ride)) {
    const r = data.routes.find(r => r[0] === o.ride.kind && r[1] === o.ride.ref && r[3].includes(origin) && r[3].indexOf(o.ride.alight) > r[3].indexOf(origin));
    assert.ok(r, `висадка ${o.ride.ref} пізніше за зупинку посадки`);
    assert.ok(o.walkM <= BOARD_MAX_M);
    assert.equal(o.ride.board, origin);
  }
  for (let i = 1; i < opts.length; i++) assert.ok(opts[i - 1].s <= opts[i].s);
});

test('інтервал маршруту за часом доби і днем тижня', async () => {
  const { routeInterval, groundOptions } = await import('../src/domain/groundTrip.js');
  const d = { intervals: { 'trolley|42': [10, 15, 20, 18], 'bus|5': [null, 30, null, null] } };
  const at = (day, h) => new Date(2026, 11, 14 + day, h, 0);   // 14.12.2026 — понеділок
  assert.equal(routeInterval(d, 'trolley', '42', at(0, 8)), 10);
  assert.equal(routeInterval(d, 'trolley', '42', at(0, 12)), 15);
  assert.equal(routeInterval(d, 'trolley', '42', at(0, 21)), 20);
  assert.equal(routeInterval(d, 'trolley', '42', at(5, 12)), 18);
  assert.equal(routeInterval(d, 'bus', '5', at(0, 8)), 30);
  assert.equal(routeInterval(d, 'bus', '99', at(0, 8)), null);
  // Очікування з інтервалу: найдовше — увесь інтервал
  const dest = idx('вул. Лондонська');
  const withIv = { ...data, intervals: { 'trolley|42': [40, 40, 40, 40] } };
  const o = groundOptions(withIv, dest, { now: at(0, 12) }).find(o => o.ride?.ref === '42');
  assert.equal(o.ride.wait.iv, 40);
  assert.equal(Math.round(o.hi - o.lo), 2400);
});

test('mergeTwinStops: однакова назва ближче 250 м — одна зупинка, маршрути обох боків', async () => {
  const stops = [
    { name: 'Житнiй ринок', lon: 30.5000, lat: 50.4600, near: [['B.Kontraktova_ploshcha', '13', 300]] },
    { name: 'Інша', lon: 30.5100, lat: 50.4600, near: [] },
    { name: 'Житній ринок', lon: 30.5005, lat: 50.4601, near: [['B.Kontraktova_ploshcha', '13', 210]] },
    { name: 'Житній ринок', lon: 30.6000, lat: 50.4600, near: [] },   // далеко — окрема
  ];
  const norm = n => n.toLowerCase().replace(/i/g, 'і');
  const r = mergeTwinStops(stops, [['bus', '1', 'A', [0, 1]], ['bus', '1', 'B', [1, 2]]], norm);
  assert.equal(r.stops.length, 3);
  assert.deepEqual(r.stops[0].near, [['B.Kontraktova_ploshcha', '13', 210]]);
  assert.deepEqual(r.routes.map(x => x[3]), [[0, 1], [1, 0]]);
  // До посадки — відстань зі свого боку вулиці, а не найкоротша з двох
  assert.equal(groundOptions(r, 1).find(o => o.ride)?.walkM, 300);
});

test('groundBridges: пари станцій, між якими можна проїхати одним маршрутом', async () => {
  const { groundBridges, BOARD_MAX_M: MAX } = await import('../src/domain/groundTrip.js');
  const br = groundBridges(data);
  assert.ok(br.size > 100);
  for (const v of br.values()) {
    assert.ok(v.walkX <= MAX && v.walkY <= MAX && v.x !== v.y);
    assert.ok(v.lo <= v.s && v.s <= v.hi);
  }
});
