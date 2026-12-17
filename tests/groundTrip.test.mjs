import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groundOptions, BOARD_MAX_M } from '../src/domain/groundTrip.js';

const raw = JSON.parse(readFileSync(new URL('../public/ground-stops.json', import.meta.url), 'utf8'));
const data = { stops: raw.stops.map(([name, lon, lat, near]) => ({ name, lon, lat, near })), routes: raw.routes };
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
