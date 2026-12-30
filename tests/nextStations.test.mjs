import test   from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import { buildGraph, travelTimes, suggestNext, dwellMin, BREAK_MIN } from '../src/domain/nextStations.js';

const data = JSON.parse(fs.readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8'));
const stations = Object.fromEntries(data.stations.map(s => [s.slug, s]));
const graph = buildGraph(stations, data.service_breaks);

test('уся схема досяжна, пересадки й розрив рахуються', () => {
  const t = travelTimes(graph, 'R.Teatralna');
  assert.equal(t.size, data.stations.length);
  assert.deepEqual(t.get('R.Khreshchatyk'), { min: 2, transfers: 0, viaBreak: false });
  assert.equal(t.get('G.Zoloti_vorota').transfers, 1);
  assert.equal(t.get('G.Osokorky').viaBreak, data.service_breaks.length > 0);
});

test('найближча, найбільше роботи й кілька поспіль — у межах часу', () => {
  const work = { 'R.Khreshchatyk': 1, 'R.Vokzalna': 1, 'B.Maidan_Nezalezhnosti': 5, 'G.Chervonyi_khutir': 9 };
  const r = suggestNext({ graph, from: 'R.Teatralna', budget: 30, work: s => work[s] || 0 });
  assert.equal(r.nearest.slug, 'R.Khreshchatyk');
  assert.equal(r.most.slug, 'B.Maidan_Nezalezhnosti');
  assert.ok(r.chain.stops.length >= 2 && r.chain.min <= 30);
  assert.ok(!r.chain.stops.some(p => p.slug === 'G.Chervonyi_khutir'));
});

test('нічого в межах часу — пропозицій немає', () => {
  const r = suggestNext({ graph, from: 'R.Teatralna', budget: 15, work: s => (s === 'G.Chervonyi_khutir' ? 3 : 0) });
  assert.deepEqual(r, { nearest: null, most: null, chain: null });
});

test('переїзд крізь Славутич — одна година, а не дві', () => {
  const t = travelTimes(graph, 'G.Vydubychi').get('G.Osokorky');
  if (!data.service_breaks.length) return assert.equal(t.min, 4);
  // Один розрив (Славутич працює) — година плюс перегін; два розриви поспіль (Славутич закритий) — одна година
  assert.ok(t.min >= BREAK_MIN && t.min < BREAK_MIN + 10, `вийшло ${t.min} хв`);
});

test('час на станції: пік 10, менше поїздів 15, ще менше 20', () => {
  const red = data.line_intervals.red;
  assert.equal(dwellMin(red, new Date(2026, 11, 9, 8, 30)), 10);  // середа, пік
  assert.equal(dwellMin(red, new Date(2026, 11, 9, 13, 0)), 15);  // середа, день
  assert.equal(dwellMin(red, new Date(2026, 11, 9, 22, 30)), 20); // вечір
  assert.equal(dwellMin(red, new Date(2026, 11, 9, 4, 0)), 20);   // поїздів немає
});

test('час на станціях входить у бюджет', () => {
  const work = { 'R.Khreshchatyk': 1, 'R.Arsenalna': 1, 'R.Dnipro': 1 };
  const r = suggestNext({ graph, from: 'R.Teatralna', budget: 30, work: s => work[s] || 0, dwell: () => 10 });
  assert.equal(r.nearest.dwell, 10);
  assert.ok(r.chain.min <= 30 && r.chain.min === r.chain.ride + r.chain.dwell);
  assert.equal(r.chain.stops.length, 2);
});
