import test   from 'node:test';
import assert from 'node:assert/strict';
import fs     from 'node:fs';
import { planTrip, spanRide, findPath, streetExits, exitPositions, accessSeconds,
         trainHoursNote, fmtMin, DEPTH_M, exitWalk, onlyFirstGone } from '../src/domain/travelTime.js';
import { legsFromTrip, logText, fmtClock, nextSelection, measureVerdict } from '../src/domain/stopwatchLog.js';

const data = JSON.parse(fs.readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const stations = Object.fromEntries(data.stations.map(s => [s.slug, s]));
const IV = data.line_intervals;
const NOON = new Date(2026, 11, 15, 12, 0); // понеділок

test('глибина відома для кожної станції', () => {
  for (const slug of Object.keys(stations)) assert.ok(slug in DEPTH_M, slug);
});

test('перегін — з розкладу останнього поїзда, в обидва боки', () => {
  const there = spanRide(stations, IV, 'R.Akademmistechko', 'R.Zhytomyrska');
  const back  = spanRide(stations, IV, 'R.Zhytomyrska', 'R.Akademmistechko');
  assert.equal(there.terminal, 'Лісова');
  assert.equal(back.terminal, 'Академмістечко');
  assert.ok(there.min >= 1 && there.min <= 5);
  assert.ok(back.min >= 1 && back.min <= 5);
});

test('усі станції в межах лінії доступні, поїздка Академмістечко → Лісова — 30–45 хв у поїзді', () => {
  const trip = planTrip(stations, IV, [], 'R.Akademmistechko', 'R.Lisova', { now: NOON });
  const ride = trip.steps.find(s => s.kind === 'ride');
  assert.equal(ride.spans, 17);
  assert.ok(ride.s >= 30 * 60 && ride.s <= 45 * 60, String(ride.s));
  assert.ok(trip.total.lo <= trip.total.s && trip.total.s <= trip.total.hi);
});

test('з пересадкою: кроки йдуть по порядку', () => {
  const trip = planTrip(stations, IV, [], 'R.Teatralna', 'G.Pecherska', { now: NOON });
  assert.deepEqual(trip.steps.map(s => s.kind), ['in', 'transfer', 'wait', 'ride', 'out']);
  assert.equal(trip.steps[1].to, 'G.Zoloti_vorota');
});

test('розрив руху перекриває дорогу', () => {
  const breaks = [{ between: ['G.Vydubychi', 'G.Slavutych'], note: 'Не курсують' }];
  assert.deepEqual(findPath(stations, IV, breaks, 'G.Syrets', 'G.Chervonyi_khutir', NOON), { blocked: 'Не курсують' });
});

test('вибраний вихід: вагон і двері, вужчий проміжок', () => {
  const any  = planTrip(stations, IV, [], 'R.Lisova', 'R.Arsenalna', { now: NOON });
  const exit = planTrip(stations, IV, [], 'R.Lisova', 'R.Arsenalna', { now: NOON, exitNum: '1' });
  assert.ok(exit.total.hi - exit.total.lo < any.total.hi - any.total.lo);
  assert.deepEqual(exit.steps.at(-1).positions, exitPositions(stations, 'R.Arsenalna', '1', 'R.Dnipro'));
  assert.ok(exit.steps.at(-1).positions.length > 0);
});

test('виходи на вулицю — без переходів, за номером', () => {
  const nums = streetExits(stations['R.Teatralna']);
  assert.ok(nums.length > 0);
  assert.deepEqual([...nums].sort((a, b) => parseInt(a, 10) - parseInt(b, 10)), nums);
});

test('глибока станція довша за мілку', () => {
  assert.ok(accessSeconds('R.Arsenalna', 'in').s > accessSeconds('B.Obolon', 'in').s + 120);
});

test('поза годинами руху — підказка про перший чи останній поїзд', () => {
  const s = stations['R.Akademmistechko'];
  assert.match(trainHoursNote(s, 'Лісова', new Date(2026, 11, 15, 4, 30)), /Перший поїзд/);
  assert.match(trainHoursNote(s, 'Лісова', new Date(2026, 11, 16, 0, 40)), /Останній поїзд/);
  assert.equal(trainHoursNote(s, 'Лісова', NOON), null);
  // Дійдемо після останнього, але зараз він ще не пішов — не «пішов»
  const tr = s.schedule.trains['Лісова'];
  const [hh, mm] = tr.last.split(':').map(Number);
  const lastAt = new Date(2026, 11, 15, hh, mm);
  const later = new Date(lastAt.getTime() + 5 * 60000), before = new Date(lastAt.getTime() - 10 * 60000);
  assert.match(trainHoursNote(s, 'Лісова', later, before), / \(за десять хвилин\)$/);
  assert.match(trainHoursNote(s, 'Лісова', later, later), /пішов/);
  // 30 хв — лише «пішов»; до 90 хв — обидва; далі — лише перший
  const after = m => new Date(lastAt.getTime() + m * 60000);
  assert.doesNotMatch(trainHoursNote(s, 'Лісова', after(20), after(20)), /Перший/);
  const both = trainHoursNote(s, 'Лісова', after(60), after(60));
  assert.match(both, /пішов/); assert.match(both, /Перший/);
  assert.doesNotMatch(trainHoursNote(s, 'Лісова', after(120), after(120)), /пішов/);
  assert.match(trainHoursNote(s, 'Лісова', after(120), after(120)), /Перший/);
});

test('секундомір: позначки з кроків і текст замірів', () => {
  const trip = planTrip(stations, IV, [], 'R.Lisova', 'R.Chernihivska', { now: NOON });
  const legs = legsFromTrip(trip, s => stations[s].name);
  assert.deepEqual(legs.map(l => l.label), ['На пероні', 'У поїзді', 'Вихід з вагона, Чернігівська', 'На вулиці']);
  const run = { start: NOON.getTime(), from: 'R.Lisova', to: 'R.Chernihivska', exit: null, legs, marks: [60000, 200000, 330000, 420000] };
  const text = logText([run], s => stations[s].name);
  assert.match(text, /Лісова → Чернігівська/);
  assert.match(text, /разом 7:00/);
  assert.equal(fmtClock(3725000), '1:02:05');
  assert.equal(fmtMin(30), '<1');
});

test('уточнений розробником час замінює оцінку кроку', () => {
  const base = planTrip(stations, IV, [], 'R.Lisova', 'R.Arsenalna', { now: NOON });
  const keys = base.steps.map(s => s.confKey);
  assert.deepEqual(keys, ['time:in', undefined, 'time:ride:R.Arsenalna', 'time:out']);
  const fixed = planTrip(stations, IV, [], 'R.Lisova', 'R.Arsenalna', {
    now: NOON, override: (slug, key) => (slug === 'R.Arsenalna' && key === 'time:out' ? 200 : null),
  });
  const out = fixed.steps.at(-1);
  assert.equal(out.s, 200);
  assert.ok(out.corrected);
  assert.equal(fixed.steps[0].s, base.steps[0].s);
  const withExit = planTrip(stations, IV, [], 'R.Lisova', 'R.Arsenalna', { now: NOON, exitNum: '1' });
  assert.equal(withExit.steps.at(-1).confKey, 'time:out:1');
});

test('вихід далеко від середини станції — довший шлях до вулиці', () => {
  const s = stations['R.Khreshchatyk'];
  const nums = streetExits(s);
  const outs = nums.map(n => planTrip(stations, IV, [], 'R.Teatralna', 'R.Khreshchatyk', { now: NOON, exitNum: n }).steps.at(-1).s);
  assert.ok(Math.max(...outs) - Math.min(...outs) >= 120, String(outs));
  const w = exitWalk(s);
  assert.ok(w.lo <= w.s && w.s <= w.hi);
});

test('секундомір: вибір кроків і що робити із заміром', () => {
  assert.deepEqual(nextSelection(null, 2), { a: 2, b: 2 });
  assert.deepEqual(nextSelection({ a: 2, b: 2 }, 0), { a: 0, b: 2 });
  assert.deepEqual(nextSelection({ a: 0, b: 2 }, 1), { a: 1, b: 1 });
  const trip = planTrip(stations, IV, [], 'R.Lisova', 'R.Chernihivska', { now: NOON });
  const [inLeg, waitLeg] = legsFromTrip(trip, s => stations[s].name);
  assert.equal(measureVerdict(waitLeg, 300), null);
  assert.equal(measureVerdict(inLeg, inLeg.est + 10), 'confirm');
  assert.equal(measureVerdict(inLeg, inLeg.est + 60), 'correct');
  assert.equal(inLeg.confKey, 'time:in');
});

test('відстані: Оболонь → Хрещатик, вихід 1', async () => {
  const { tripDistances, distanceLines } = await import('../src/domain/travelTime.js');
  const slug = n => data.stations.find(s => s.name === n).slug;
  const trip = planTrip(stations, IV, data.service_breaks, slug('Оболонь'), slug('Хрещатик'), { exitNum: 1, now: NOON });
  const d = tripDistances(stations, trip, 1);
  console.log(distanceLines(d).join(' / '));
  assert.ok(d.rail > 5000 && d.rail < 12000, String(d.rail));
  assert.ok(d.walk > 300 && d.walk < 1500, String(d.walk));
  assert.ok(d.escalator > 0);
  const [metro, walk, esc] = distanceLines(d);
  assert.match(metro, /^\d+00 м на метро$/);
  assert.match(walk, /^\d+0 м пішки$/);
  assert.match(esc, /^\d+0 м на ескалаторі$/);
});

test('вагон і двері до кожного вестибюля кінцевої', async () => {
  const { exitGroups } = await import('../src/domain/travelTime.js');
  const g = exitGroups(stations, 'R.Khreshchatyk', 'R.Arsenalna');
  assert.ok(g.length >= 2, JSON.stringify(g));
  assert.deepEqual(g[0].nums, ['1']);
  assert.ok(g.every(x => x.positions.length && x.nums.length));
});

test('групи виходів підписані як вестибюлі в даних', async () => {
  const { exitGroups } = await import('../src/domain/travelTime.js');
  const g = exitGroups(stations, 'B.Vasylkivska', 'B.Holosiivska');
  const want = Object.values(stations['B.Vasylkivska'].exits_catalog).map(v => v.label);
  assert.deepEqual(g.flatMap(x => x.labels).sort(), want.sort());
});

test('глибина: Лісова → Золоті ворота — вниз на переході, вгору на виході', async () => {
  const { tripDistances, distanceLines } = await import('../src/domain/travelTime.js');
  const trip = planTrip(stations, IV, data.service_breaks, 'R.Lisova', 'G.Zoloti_vorota', { now: NOON });
  const d = tripDistances(stations, trip);
  assert.equal(d.down, 26.5);
  assert.equal(d.up, 96.5);
  assert.equal(distanceLines(d).at(-1), '27 м вниз, 97 м вгору');
});

test('лише перехід — без рядка «на метро»', async () => {
  const { tripDistances, distanceLines } = await import('../src/domain/travelTime.js');
  const trip = planTrip(stations, IV, data.service_breaks, 'R.Teatralna', 'G.Zoloti_vorota', { now: NOON });
  const lines = distanceLines(tripDistances(stations, trip));
  assert.ok(!lines.some(l => l.includes('на метро')), lines.join(' / '));
  assert.ok(lines.some(l => l.endsWith('пішки')));
});

test('станція посадки: попередження за 30 хв до останнього, пересадка — лише якщо не встигаємо', () => {
  const s = stations['R.Akademmistechko'];
  const [hh, mm] = s.schedule.trains['Лісова'].last.split(':').map(Number);
  const at = m => new Date(new Date(2026, 11, 15, hh, mm).getTime() + m * 60000);
  assert.equal(trainHoursNote(s, 'Лісова', at(-25), at(-25), 30), `Останній поїзд від станції ${s.name} о ${s.schedule.trains['Лісова'].last} (за 25 хвилин)`);
  assert.match(trainHoursNote(s, 'Лісова', at(-3), at(-3), 30), /\(за три хвилини\)$/);
  assert.equal(trainHoursNote(s, 'Лісова', at(-31), at(-31), 30), null);
  assert.equal(trainHoursNote(s, 'Лісова', at(-25), at(-25)), null);
});

test('перший поїзд: відлік за 30 хв', () => {
  const s = stations['R.Akademmistechko'];
  const [hh, mm] = s.schedule.trains['Лісова'].first.split(':').map(Number);
  const at = m => new Date(new Date(2026, 11, 15, hh, mm).getTime() + m * 60000);
  assert.match(trainHoursNote(s, 'Лісова', at(-20), at(-20), 30), /^Перший поїзд .* \(за 20 хвилин\)$/);
  assert.match(trainHoursNote(s, 'Лісова', at(-15), at(-25), 30), /\(за 25 хвилин\)$/);
  assert.match(trainHoursNote(s, 'Лісова', at(-40), at(-40), 30), /^Перший поїзд від станції .* о \d\d:\d\d$/);
  assert.match(trainHoursNote(s, 'Лісова', at(-20), at(-20)), /о \d\d:\d\d$/);
});

test('minutesWords', async () => {
  const { minutesWords } = await import('../src/domain/travelTime.js');
  assert.equal(minutesWords(1), 'одну хвилину');
  assert.equal(minutesWords(3), 'три хвилини');
  assert.equal(minutesWords(5), "п'ять хвилин");
  assert.equal(minutesWords(10), 'десять хвилин');
  assert.equal(minutesWords(12), '12 хвилин');
  assert.equal(minutesWords(21), '21 хвилину');
  assert.equal(minutesWords(23), '23 хвилини');
});

test('onlyFirstGone: лише перший «пішов», «ще не пішов» лишається', () => {
  const a = 'Останній поїзд від станції Лісова пішов о 23:30';
  const b = 'Останній поїзд від станції Майдан Незалежності пішов о 23:50';
  const c = 'Останній поїзд від станції Хрещатик о 23:55 (за три хвилини)';
  assert.deepEqual(onlyFirstGone([a, b, c]), [a, c]);
  assert.deepEqual(onlyFirstGone([c, b]), [c, b]);
});

test('перший поїзд — лише зі станції посадки, не зі станції пересадки', () => {
  const night = new Date(2026, 11, 16, 4, 0);
  const trip = planTrip(stations, IV, [], 'R.Lisova', 'B.Poshtova_ploshcha', { now: night });
  const firsts = trip.notes.join('\n').split('\n').filter(l => l.startsWith('Перший поїзд'));
  assert.equal(firsts.length, 1);
  assert.match(firsts[0], /Лісова/);
});
