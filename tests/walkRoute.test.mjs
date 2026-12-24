import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.location ??= { search: '', hash: '', hostname: 'localhost', href: 'http://localhost/' };
const mem = new Map();
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
  key: i => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
  clear: () => mem.clear(),
};


const { state } = await import('../src/core/state.js');
const { exitCoordinates, exitPoint, walkRouteUrl } = await import('../src/features/walkRoute.js');

const data = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8'));
state.stationsData = Object.fromEntries(data.stations.map(s => [s.slug, s]));

const exitsOf = slug => Object.values(state.stationsData[slug].exits_catalog);

test('маршрут веде саме на координати виходу', () => {
  const ex = exitsOf('R.Akademmistechko').flatMap(v => v.exit_numbers).find(e => e.num === '5');
  assert.deepEqual(exitCoordinates('R.Akademmistechko', '5'), ex.coordinates);
});

test('вихід без координат → інший вихід того самого вестибюля', () => {
  for (const [slug, num] of [['R.Chernihivska', '4'], ['R.Chernihivska', '5'], ['R.Arsenalna', '2']]) {
    const home = exitsOf(slug).find(v => v.exit_numbers.some(e => e.num === num));
    const c = exitCoordinates(slug, num);
    assert.ok(c, `${slug} ${num}`);
    const sameVest = home.exit_numbers.some(e => e.coordinates === c);
    const anyVest  = exitsOf(slug).some(v => v.exit_numbers?.some(e => e.coordinates === c));
    assert.ok(home.exit_numbers.some(e => e.coordinates) ? sameVest : anyVest, `${slug} ${num}`);
  }
});

test('кожна станція має хоч один вихід з координатами', () => {
  for (const slug of Object.keys(state.stationsData)) {
    if (!exitsOf(slug).some(v => v.exit_numbers?.length)) continue;
    assert.ok(exitCoordinates(slug, '1') || exitCoordinates(slug, 'x'), slug);
  }
});

const OBOLON = [30.49893, 50.50065];
const LABEL  = 'Оболонь, вихід 3';
const plus   = t => encodeURIComponent(t).replace(/%20/g, '+');

test('Google Maps: від адреси, ціль — координати з підписом', () => {
  assert.equal(walkRouteUrl('вулиця Йорданська, 5, Київ', OBOLON, LABEL, 'google'),
    `https://maps.google.com/maps?saddr=${plus('вулиця Йорданська, 5, Київ')}&daddr=50.50065,30.49893+(${plus(LABEL)})&dirflg=w`);
});

test('Google Maps: порожня адреса — від поточного місця', () => {
  assert.equal(walkRouteUrl('', OBOLON, LABEL, 'google'),
    `https://maps.google.com/maps?daddr=50.50065,30.49893+(${plus(LABEL)})&dirflg=w`);
});

test('Apple Maps: точка виходу з назвою', () => {
  assert.equal(walkRouteUrl('', OBOLON, LABEL, 'apple'),
    `https://maps.apple.com/place?coordinate=50.50065,30.49893&name=${encodeURIComponent(LABEL)}`);
});

test('OsmAnd (ПК): osmand.net/map/navigate пішки', () => {
  assert.equal(walkRouteUrl('', OBOLON, LABEL, 'osmand'),
    'https://osmand.net/map/navigate/?end=50.50065,30.49893&profile=pedestrian');
});

test('вихід без координат — підпис з номером виходу, куди веде маршрут', () => {
  const p = exitPoint('R.Chernihivska', '4');
  assert.ok(p && p.num !== '4');
});

test('далі 5 км — громадським транспортом у Google Maps, навіть якщо обрано Apple', () => {
  assert.match(walkRouteUrl('', OBOLON, LABEL, 'google', true), /&dirflg=r$/);
  assert.match(walkRouteUrl('', OBOLON, LABEL, 'apple', true), /^https:\/\/maps\.google\.com\/maps\?.*&dirflg=r$/);
  assert.match(walkRouteUrl('', OBOLON, LABEL, 'osmand', true), /profile=pedestrian|osmand/);
});
