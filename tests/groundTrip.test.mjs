import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groundOptions, groundOptionsFrom, groundBridges, bridgeAt, rideWait, mergeTwinStops, BOARD_MAX_M } from '../src/domain/groundTrip.js';
import { normalizeSearchText } from '../src/data/exitSearch.js';

// Як у застосунку (stopSearch.js): два боки вулиці — одна зупинка
const raw = JSON.parse(readFileSync(new URL('../public/ground-stops.json', import.meta.url), 'utf8'));
const data = {
  ...mergeTwinStops(raw.stops.map(([name, lon, lat, near]) => ({ name, lon, lat, near })), raw.routes, normalizeSearchText),
  intervals: raw.intervals, hours: raw.hours, deps: raw.deps,
};
const idx = name => data.stops.findIndex(s => s.name === name);
/** 21.12.2026 — понеділок, 26-те — субота. */
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);
const NOON = at(21, 12);

test('до вул. Лондонської — тролейбусом від метро, у правильний бік', () => {
  const dest = idx('вул. Лондонська');
  assert.ok(dest >= 0);
  const opts = groundOptions(data, dest, { now: NOON });
  assert.ok(opts.length > 0);
  for (const o of opts.filter(o => o.ride)) {
    const seq = data.routes.find(r => r[0] === o.ride.kind && r[1] === o.ride.ref && r[3].indexOf(dest) > r[3].indexOf(o.ride.board) && r[3].includes(o.ride.board));
    assert.ok(seq, `посадка ${o.ride.ref} раніше за зупинку призначення`);
    assert.ok(o.walkM <= BOARD_MAX_M);
  }
  assert.ok(opts.some(o => o.ride?.kind === 'trolley' && ['30', '22К', '42'].includes(o.ride.ref)), JSON.stringify(opts.slice(0, 5)));
});

test('удень нічні маршрути, а вночі денні — останні в списку, з часом першого рейсу', () => {
  const isNight = o => /Н$/.test(o.ride?.ref || '');
  let seen = 0;
  for (let d = 0; d < data.stops.length; d += 5) {
    for (const [now, bad] of [[NOON, isNight], [at(22, 2, 30), o => o.ride && !isNight(o)]]) {
      for (const o of groundOptions(data, d, { now }).filter(bad)) {
        assert.ok(o.ride.wait.first > now && o.ride.wait.avg > 7200, `${o.ride.ref} ${now}`);
        seen++;
      }
    }
  }
  assert.ok(seen > 500, String(seen));
});

// Чотири зупинки за 1 км одна від одної; рейс 30 хв, тож між сусідніми — по 10
const line = (hours, ref = '1', intervals = [20, 20, 20, 30]) => {
  const stops = [0, 1, 2, 3].map(i => ({ name: `з${i}`, lon: 30.5, lat: 50.4 + i * 0.009, near: [] }));
  return { stops, routes: [['bus', ref, 'з3', [0, 1, 2, 3]]], intervals: { [`bus|${ref}`]: intervals }, hours: hours && { [`bus|${ref}|з3`]: hours } };
};
const hhmm = d => d && `${d.getDate()} ${d.toTimeString().slice(0, 5)}`;
const wait = (d, i, now) => {
  const w = rideWait(d, d.routes[0], i, now);
  return w && { avg: Math.round(w.avg / 60), max: Math.round(w.max / 60), first: hhmm(w.first), gone: hhmm(w.gone), last: hhmm(w.last) };
};

test('rideWait: до першого рейсу, у межах руху, після останнього', () => {
  const d = line([30, [360, 1380], [420, 1380]]);   // будні 06:00–23:00, вихідні з 07:00
  assert.deepEqual(wait(d, 0, at(21, 12)), { avg: 10, max: 20, first: undefined, gone: undefined, last: null });
  assert.deepEqual(wait(d, 0, at(21, 2, 30)), { avg: 210, max: 210, first: '21 06:00', gone: null, last: undefined });
  // На третій зупинці все на 20 хв пізніше
  assert.equal(wait(d, 2, at(21, 5, 50)).first, '21 06:20');
  assert.deepEqual(wait(d, 2, at(21, 23, 12)), { avg: 8, max: 8, first: undefined, gone: undefined, last: '21 23:20' });
  assert.equal(wait(d, 0, at(21, 21, 50)).last, null);      // до останнього ще понад годину
  assert.equal(wait(d, 0, at(21, 22, 10)).last, '21 23:00');
  // Останній щойно пішов — наступний аж уранці; у суботу — пізніше
  assert.deepEqual(wait(d, 0, at(21, 23, 40)), { avg: 380, max: 380, first: '22 06:00', gone: '21 23:00', last: undefined });
  assert.deepEqual(wait(d, 0, at(25, 23, 40)), { avg: 440, max: 440, first: '26 07:00', gone: '25 23:00', last: undefined });
  assert.equal(wait(d, 0, at(22, 1, 0)).gone, null);        // пішов понад 1,5 год тому
});

test('rideWait: рейси після півночі — ще попереднього дня', () => {
  const d = line([30, [360, 1461], []]);                    // лише будні, 06:00–00:21
  assert.deepEqual(wait(d, 0, at(22, 0, 11)), { avg: 10, max: 10, first: undefined, gone: undefined, last: '22 00:21' });
  assert.equal(wait(d, 0, at(26, 0, 11)).last, '26 00:21'); // ніч на суботу — розклад п'ятниці
  assert.equal(wait(d, 0, at(26, 0, 30)).first, '28 06:00'); // далі — аж у понеділок
  assert.equal(wait(line([30, []]), 0, at(21, 12)), null);
});

test('rideWait: перерва вдень (лише години пік)', () => {
  const d = line([30, [360, 540, 960, 1140]]);              // 06:00–09:00, 16:00–19:00
  const w = rideWait(d, d.routes[0], 0, at(21, 8, 30));
  assert.deepEqual([hhmm(w.last), w.pause, Math.round(w.avg / 60)], ['21 09:00', true, 10]);
  const n = rideWait(d, d.routes[0], 0, at(21, 9, 30));
  assert.deepEqual([hhmm(n.first), n.pause, n.gone], ['21 16:00', true, null]);
  assert.equal(rideWait(d, d.routes[0], 0, at(21, 18, 30)).pause, false);
});

test('rideWait: до першого рейсу інтервал — той, що буде після нього', () => {
  // Пік 8, день 20, вечір (і до 07:00) 30; після перерви о 16:00 — уже денний
  const d = line([30, [360, 540, 960, 1140]], '1', [8, 20, 30, 30]);
  assert.equal(rideWait(d, d.routes[0], 0, at(21, 2, 30)).iv, 30);
  assert.equal(rideWait(d, d.routes[0], 0, at(21, 9, 30)).iv, 20);
  assert.equal(rideWait(d, d.routes[0], 0, at(21, 8, 30)).iv, 8);
});

test('кілька маршрутів між тими самими зупинками — один варіант, частіші перші', () => {
  const stops = [0, 1, 2, 3].map(i => ({ name: `з${i}`, lon: 30.5, lat: 50.4 + i * 0.009, near: i ? [] : [['x', '1', 100]] }));
  const d = {
    stops,
    routes: [['bus', '5', 'з3', [0, 1, 2, 3]], ['trolley', '7', 'з3', [0, 1, 2, 3]], ['bus', '9', 'з3', [0, 1, 2, 3]]],
    intervals: { 'bus|5': [30, 30, 30, 30], 'trolley|7': [20, 20, 20, 20], 'bus|9': [60, 60, 60, 60] },
  };
  const [o, ...rest] = groundOptions(d, 3, { now: NOON }).filter(o => o.ride);
  assert.equal(rest.length, 0);
  assert.deepEqual(o.ride.group.map(g => `${g.kind} ${g.ref} ${g.iv}`), ['trolley 7 20', 'bus 5 30', 'bus 9 60']);
  assert.equal(o.ride.wait.iv, 10);                  // 1/20 + 1/30 + 1/60 = 1/10
  assert.equal(Math.round(o.ride.wait.avg / 60), 5);
  // Без розкладу в одного — спільного інтервалу не показуємо
  delete d.intervals['bus|9'];
  const [m] = groundOptions(d, 3, { now: NOON }).filter(o => o.ride);
  assert.equal(m.ride.group.length, 3);
  assert.equal(m.ride.wait.iv, null);
});

test('rideWait: на першій зупинці — точне відправлення за розкладом, далі — за інтервалом', () => {
  const d = line([30, [360, 1380]]);
  d.deps = { 'bus|1|з3': [[360, 25, 15, 20]] };          // 06:00, 06:25, 06:40, 07:00
  const w = rideWait(d, d.routes[0], 0, at(21, 6, 10));
  assert.deepEqual([hhmm(w.dep), Math.round(w.avg / 60), w.max, w.min], ['21 06:25', 15, w.avg, w.avg]);
  assert.equal(hhmm(rideWait(d, d.routes[0], 0, at(21, 6, 40)).dep), '21 06:40');
  // Далі від першої зупинки — як і раніше, за інтервалом
  assert.equal(rideWait(d, d.routes[0], 1, at(21, 6, 10)).dep, undefined);
  // Після останнього відправлення зі списку — теж за інтервалом
  assert.equal(rideWait(d, d.routes[0], 0, at(21, 12)).dep, undefined);
});

test('з першої зупинки маршрути не об\'єднуються: відомо, котрий піде першим', () => {
  const stops = [0, 1, 2, 3].map(i => ({ name: `з${i}`, lon: 30.5, lat: 50.4 + i * 0.009, near: i ? [] : [['x', '1', 100]] }));
  const d = {
    stops,
    routes: [['bus', '5', 'з3', [0, 1, 2, 3]], ['bus', '9', 'з3', [0, 1, 2, 3]]],
    intervals: { 'bus|5': [30, 30, 30, 30], 'bus|9': [20, 20, 20, 20] },
    hours: { 'bus|5|з3': [30, [360, 1380]], 'bus|9|з3': [30, [360, 1380]] },
    deps: { 'bus|5|з3': [[725]], 'bus|9|з3': [[735]] },  // 12:05 і 12:15
  };
  const opts = groundOptions(d, 3, { now: NOON }).filter(o => o.ride);
  assert.deepEqual(opts.map(o => [o.ride.ref, !!o.ride.group, hhmm(o.ride.wait.dep)]), [['5', false, '21 12:05'], ['9', false, '21 12:15']]);
});

test('rideWait: без розкладу — лише з 06:00 до 22:00, нічні — з 00:00 до 05:00', () => {
  const day = line(null, '455', null), night = line(null, '9Н', null);
  const w = (d, now) => rideWait(d, d.routes[0], 0, now);
  assert.deepEqual([w(day, NOON).known, w(day, NOON).iv, w(day, NOON).max, w(day, NOON).last], [false, null, 600, null]);
  assert.deepEqual([hhmm(w(day, at(21, 2, 30)).first), hhmm(w(day, at(21, 22, 10)).first)], ['21 06:00', '22 06:00']);
  assert.equal(w(day, at(21, 22, 10)).gone, null);          // коли пішов останній, не знаємо
  assert.deepEqual([w(night, at(21, 2, 30)).first, hhmm(w(night, NOON).first)], [undefined, '22 00:00']);
});

test('нічний автобус їде за розкладом, денний — за відстанню', () => {
  const ride = ref => {
    const d = line([6, [0, 300]], ref);
    d.stops[3].near = [['X', '1', 50]];
    return Math.round(groundOptionsFrom(d, 0, { now: at(21, 2, 30) })[0].ride.s / 60);
  };
  assert.deepEqual([ride('9Н'), ride('9')], [6, 13]);
});

test('leave: час прибуття на зупинку — після метро', () => {
  const dest = idx('вул. Лондонська');
  const near = groundOptions(data, dest, { now: at(21, 21, 0) }).find(o => o.ride?.ref === '42');
  // Метро до цієї станції 3 години — останній «42» уже поїхав
  const late = groundOptions(data, dest, { now: at(21, 21, 0), leave: slug => (slug === near.slug ? 3 * 3600 : 0) })
    .find(o => o.ride?.ref === '42' && o.slug === near.slug);
  assert.equal(near.ride.wait.first, undefined);
  assert.ok(late.start === 3 * 3600 && late.ride.wait.first > at(22, 5, 0) && late.ride.wait.gone < at(22, 0, 0), JSON.stringify(late));
  assert.deepEqual(groundOptions(data, dest, { now: NOON, leave: () => null }), []);
});

test('закриту станцію не пропонуємо', () => {
  const dest = idx('вул. Лондонська');
  const opts = groundOptions(data, dest, { now: NOON, isOpen: slug => slug !== 'R.Shuliavska' });
  assert.ok(!opts.some(o => o.slug === 'R.Shuliavska'));
});

test('від зупинки до метро — у правильний бік, вихід близько до зупинки висадки', () => {
  const origin = idx('вул. Лондонська');
  const opts = groundOptionsFrom(data, origin, { now: NOON });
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
  const { routeInterval } = await import('../src/domain/groundTrip.js');
  const d = { intervals: { 'trolley|42': [10, 15, 20, 18], 'bus|5': [null, 30, null, null] } };
  assert.equal(routeInterval(d, 'trolley', '42', at(21, 8)), 10);
  assert.equal(routeInterval(d, 'trolley', '42', at(21, 12)), 15);
  assert.equal(routeInterval(d, 'trolley', '42', at(21, 21)), 20);
  assert.equal(routeInterval(d, 'trolley', '42', at(26, 12)), 18);
  assert.equal(routeInterval(d, 'bus', '5', at(21, 8)), 30);
  assert.equal(routeInterval(d, 'bus', '99', at(21, 8)), null);
  // Очікування з інтервалу: найдовше — увесь інтервал
  const dest = idx('вул. Лондонська');
  // Без точних відправлень з першої зупинки (там очікування не з інтервалу)
  const withIv = { ...data, intervals: { 'trolley|42': [40, 40, 40, 40] }, deps: {} };
  const o = groundOptions(withIv, dest, { now: NOON }).find(o => o.ride?.ref === '42');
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
  assert.equal(groundOptions(r, 1, { now: NOON }).find(o => o.ride)?.walkM, 300);
});

test('groundBridges: пари станцій, між якими можна проїхати одним маршрутом', () => {
  const br = groundBridges(data);
  assert.ok(br.size > 100);
  for (const list of br.values()) {
    list.forEach((v, i) => {
      assert.ok(v.walkX <= BOARD_MAX_M && v.walkY <= BOARD_MAX_M && v.x !== v.y);
      assert.ok(!i || list[i - 1].s <= v.s);
      const full = bridgeAt(data, v, NOON);
      if (full) assert.ok(v.s <= full.lo && full.lo <= full.s && full.s <= full.hi);
    });
  }
});

test('Осокорки – Видубичі: 3М удень, а вночі — час першого рейсу', () => {
  const road = groundBridges(data).get('G.Osokorky|G.Vydubychi').find(b => b.ride.ref === '3М');
  assert.ok(road);
  const w = (h, m) => bridgeAt(data, road, at(22, h, m)).ride.wait;
  assert.equal(w(12, 0).first, undefined);
  assert.ok(w(3, 0).first > at(22, 5, 0) && w(3, 0).first < at(22, 7, 0), hhmm(w(3, 0).first));
  assert.ok(w(23, 59).first > at(23, 5, 0) && w(23, 59).first < at(23, 7, 0), hhmm(w(23, 59).first));
});
