// Зупинки, перевірені вручну (scripts/data/checked-stops.json), масове оновлення даних не змінює.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const checked = Object.entries(read('scripts/data/checked-stops.json').stops);
const snapshot = new Map(read('scripts/data/gis-route-stops.json').stops.map(([code, ...s]) => [code, s]));
const present = checked.filter(([code]) => snapshot.has(code));

test('назва й точка перевірених зупинок ті самі', () => {
  const changed = present
    .filter(([code, c]) => JSON.stringify(snapshot.get(code)) !== JSON.stringify([c.name, c.lon, c.lat]))
    .map(([code, c]) => `${code} «${c.name}»: тепер ${snapshot.get(code)}`);
  assert.deepEqual(changed, [], 'після нової перевірки виправте й scripts/data/checked-stops.json');
});

test('перевірені зупинки не зникли масово', () => {
  // Окрему зупинку місто може закрити, але не десятки відразу
  assert.ok(present.length >= checked.length * 0.97, `лишилось ${present.length} з ${checked.length}`);
});

test('перевірені точки є в даних застосунку', () => {
  const points = new Set(read('public/ground-stops.json').stops.map(([, lon, lat]) => `${lon},${lat}`));
  const lost = present.filter(([, c]) => !points.has(`${c.lon},${c.lat}`)).map(([code, c]) => `${code} «${c.name}»`);
  assert.deepEqual(lost, []);
});
