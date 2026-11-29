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
const { exitCoordinates, walkRouteUrl } = await import('../src/features/walkRoute.js');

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

test('Google Maps: пішки, від адреси до lat,lng', () => {
  const url = walkRouteUrl('вулиця Йорданська, 5, Київ', [30.49893, 50.50065]);
  assert.match(url, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=/);
  assert.match(url, /destination=50\.50065,30\.49893&travelmode=walking$/);
  assert.ok(url.includes(encodeURIComponent('вулиця Йорданська, 5, Київ')));
});

test('OsmAnd (не Android): osmand.net/map/navigate пішки', () => {
  const url = walkRouteUrl('вулиця Йорданська, 5, Київ', [30.49893, 50.50065], 'osmand');
  assert.equal(url, 'https://osmand.net/map/navigate/?end=50.50065,30.49893&profile=pedestrian');
});

test('порожня адреса — маршрут від поточного місця', () => {
  assert.equal(walkRouteUrl('', [30.49893, 50.50065], 'google'),
    'https://www.google.com/maps/dir/?api=1&destination=50.50065,30.49893&travelmode=walking');
  assert.equal(walkRouteUrl('', [30.49893, 50.50065], 'apple'),
    'https://maps.apple.com/?daddr=50.50065,30.49893&dirflg=w');
});
