// Тривога: рівень за причинами з API «Київ Цифровий» і станції, закриті під час неї.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
globalThis.location ??= { search: '', hash: '', hostname: 'localhost', href: 'http://localhost/', origin: 'http://localhost', pathname: '/' };
globalThis.history ??= { replaceState() {} };

const { alertLevel, alertClosureFor, bridgesMayClose, isStationAlertClosed, ALERT_STALE_MS } = await import('../src/domain/airAlert.js');
const { state } = await import('../src/core/state.js');

test('alertLevel: дрони — жовта, ракети й балістика — червона, без типу — unknown', () => {
  assert.equal(alertLevel(0, []), null);
  assert.equal(alertLevel(1, ['drone']), 'yellow');
  assert.equal(alertLevel(1, ['drone', 'ballistic']), 'red');
  assert.equal(alertLevel(1, ['mig']), 'red');
  assert.equal(alertLevel(1, ['massive-drone']), 'red');
  assert.equal(alertLevel(1, []), 'unknown');
});

test('alertClosureFor: станції закриті лише під час свіжої тривоги', () => {
  const now = 1_000_000_000;
  const lisova = { slug: 'R.Lisova' }, arsenalna = { slug: 'R.Arsenalna' };
  state.alertClosures = [{ stations: ['R.Lisova'], note: 'Під час тривоги станція не працює' }];

  state.airAlert = null;
  assert.equal(isStationAlertClosed(lisova, now), false);

  state.airAlert = { level: 'yellow', checkedAt: now - 1000 };
  assert.equal(alertClosureFor(lisova, now)?.note, 'Під час тривоги станція не працює');
  assert.equal(isStationAlertClosed(arsenalna, now), false);

  state.airAlert = { level: null, checkedAt: now };
  assert.equal(isStationAlertClosed(lisova, now), false);

  // Дані застаріли (немає мережі) — нічого не закриваємо
  state.airAlert = { level: 'red', checkedAt: now - ALERT_STALE_MS - 1 };
  assert.equal(isStationAlertClosed(lisova, now), false);
});

test('alertClosureFor: levels обмежує рівні, тривога без типу рахується як червона', () => {
  const now = 1_000_000_000;
  const s = { slug: 'G.Vydubychi' };
  state.alertClosures = [{ stations: ['G.Vydubychi'], levels: ['red'], note: 'x' }];
  state.airAlert = { level: 'yellow', checkedAt: now };
  assert.equal(isStationAlertClosed(s, now), false);
  state.airAlert = { level: 'red', checkedAt: now };
  assert.equal(isStationAlertClosed(s, now), true);
  state.airAlert = { level: 'unknown', checkedAt: now };
  assert.equal(isStationAlertClosed(s, now), true);
});

test('alertClosureFor: на червоному рівні (і без типу) — тексти з red, на жовтому — звичайні', () => {
  const now = 1_000_000_000;
  const s = { slug: 'R.Lisova' };
  state.alertClosures = [{ stations: ['R.Lisova'], note: 'n', detail: 'd', banner_bus: 'bus', red: { banner_bus: 'bus?', detail: 'd?' } }];
  const at = level => { state.airAlert = { level, checkedAt: now }; return alertClosureFor(s, now); };
  assert.deepEqual([at('yellow').detail, at('yellow').banner_bus], ['d', 'bus']);
  for (const level of ['red', 'unknown']) {
    assert.deepEqual([at(level).note, at(level).detail, at(level).banner_bus], ['n', 'd?', 'bus?']);
  }
  state.airAlert = null;
});

test('bridgesMayClose: лише на червоному рівні й коли тривога без типу', () => {
  const now = 1_000_000_000;
  const at = (level, age = 0) => { state.airAlert = { level, checkedAt: now - age }; return bridgesMayClose(now); };
  assert.deepEqual([at('red'), at('unknown')], [true, true]);
  assert.deepEqual([at('yellow'), at(null), at('red', ALERT_STALE_MS + 1)], [false, false, false]);
  state.airAlert = null;
});

test('Плашка: удень поїзди й 1М (на червоному — з умовою), уночі укриття й усі вестибюлі', async () => {
  const { alertBannerTexts, ruleAtLevel } = await import('../src/domain/airAlert.js');
  const { readFileSync } = await import('node:fs');
  const [rule] = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8')).alert_closures;
  const noon = new Date(2026, 11, 26, 12, 0), midnight = new Date(2026, 11, 26, 0, 9);
  const at = (level, inService) => alertBannerTexts(ruleAtLevel(rule, level), inService, inService ? noon : midnight);
  const bus = 'Автобус 1М: Палац спорту – Арсенальна – Лісова';
  assert.equal(at('yellow', true).bus, bus);
  for (const level of ['red', 'unknown']) {
    assert.equal(at(level, true).bus, `${bus}, якщо мости відкриті`);
    assert.equal(at(level, true).line, at('yellow', true).line);
  }
  for (const level of ['yellow', 'red']) {
    const night = at(level, false);
    assert.equal(night.line, 'Підземні станції працюють як укриття');
    assert.match(night.more, /^Уночі відчиняють усі вестибюлі, навіть зачинені вдень\. Не працюють Дніпро/);
    assert.equal(night.bus, '');
  }
  assert.doesNotMatch(at('red', true).more, /вестибюлі/);
  assert.deepEqual(alertBannerTexts(undefined, false, midnight), { line: '', more: '', bus: '' });
});

test('Плашка й картка: автобус 1М — лише поки він їздить в обидва боки', async () => {
  const { alertBannerTexts, alertDetail } = await import('../src/domain/airAlert.js');
  const { readFileSync } = await import('node:fs');
  const [rule] = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8')).alert_closures;
  // 25.12.2026 — п'ятниця, 26-те — субота
  const seen = (day, h, m) => {
    const now = new Date(2026, 11, day, h, m), banner = !!alertBannerTexts(rule, true, now).bus;
    assert.equal(/Автобус 1М/.test(alertDetail(rule, now)), banner);
    return banner;
  };
  assert.deepEqual([seen(25, 5, 40), seen(25, 5, 50), seen(25, 21, 6), seen(25, 21, 7), seen(25, 23, 50)], [false, true, true, false, false]);
  assert.deepEqual([seen(26, 5, 50), seen(26, 6, 0), seen(26, 21, 15), seen(26, 0, 5)], [false, true, true, false]);
  assert.equal(alertDetail(rule, new Date(2026, 11, 25, 23, 0)), 'Поїзди курсують лише Академмістечко – Арсенальна');
  // Старі дані на телефоні: без годин, автобус уже в тексті картки
  const old = { detail: 'Поїзди. Автобус 1М: А – Б', banner_bus: 'Автобус 1М: А – Б' };
  assert.equal(alertDetail(old, new Date(2026, 11, 25, 23, 0)), old.detail);
});

test('staleAlertSince: «немає свіжих даних» лише після тривоги і не довше 12 год', async () => {
  const { staleAlertSince, ALERT_UNKNOWN_MAX_MS } = await import('../src/domain/airAlert.js');
  const now = 1_000_000_000;
  state.airAlert = { level: 'red', checkedAt: now - 60_000 };
  assert.equal(staleAlertSince(now), null);              // дані свіжі
  state.airAlert = { level: 'red', checkedAt: now - ALERT_STALE_MS - 1 };
  assert.equal(staleAlertSince(now), now - ALERT_STALE_MS - 1);
  state.airAlert = { level: null, checkedAt: now - ALERT_STALE_MS - 1 };
  assert.equal(staleAlertSince(now), null);              // тривоги не було
  state.airAlert = { level: 'red', checkedAt: now - ALERT_UNKNOWN_MAX_MS - 1 };
  assert.equal(staleAlertSince(now), null);              // надто давно
});

test('уночі метро не ходить: без «лише Академмістечко – Арсенальна» й автобуса 1М', async () => {
  const { isAlertLineInService } = await import('../src/domain/airAlert.js');
  const { readFileSync } = await import('node:fs');
  const data = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8'));
  state.stationsData = Object.fromEntries(data.stations.map(s => [s.slug, s]));
  state.alertClosures = data.alert_closures;
  const [rule] = data.alert_closures;
  const at = (h, m) => isAlertLineInService(rule, new Date(2026, 11, 26, h, m));
  assert.deepEqual([at(12, 0), at(23, 50), at(0, 6)], [true, true, true]);   // останній поїзд — 00:06
  assert.deepEqual([at(0, 9), at(3, 0), at(5, 20)], [false, false, false]);
  assert.equal(at(5, 28), true);                                             // відкривається Лісова
  // Немає розкладу — показуємо як удень
  assert.equal(isAlertLineInService({ stations: ['X'] }, new Date(2026, 11, 26, 3, 0)), true);
  state.stationsData = undefined;
});

test('kyivTimeToMs і formatAlertDuration: час з API — київський', async () => {
  const { kyivTimeToMs, formatAlertDuration } = await import('../src/domain/airAlert.js');
  assert.equal(kyivTimeToMs('2026-12-11 21:48:01'), Date.UTC(2026, 11, 11, 19, 48, 1)); // зима, UTC+2
  assert.equal(kyivTimeToMs('2026-07-01 12:00:00'), Date.UTC(2026, 6, 1, 9, 0, 0));    // літо, UTC+3
  assert.equal(kyivTimeToMs(null), null);
  assert.equal(formatAlertDuration(30_000), null);
  assert.equal(formatAlertDuration(25 * 60_000), '25 хв');
  assert.equal(formatAlertDuration(60 * 60_000), '1 год');
  assert.equal(formatAlertDuration(125 * 60_000), '2 год 5 хв');
});

// ── Історія тривог: середня за 7 днів і «найдовша за …» (Linka 2026-12-27) ──
const { alertsFromHistory, alertHistoryStats, longestPeriodText, kyivTimeToMs } = await import('../src/domain/airAlert.js');

test('alertsFromHistory: пари початок–відбій, кілька «тривога» поспіль — одна, поточна відкинута', () => {
  const items = [   // як в API — від найновіших
    { state: 1, created_at: '2026-12-27 19:55:39' },
    { state: 0, created_at: '2026-12-27 18:37:16' },
    { state: 1, created_at: '2026-12-27 18:10:00' },
    { state: 1, created_at: '2026-12-27 18:00:09' },
    { state: 0, created_at: '2026-12-27 16:33:43' },
    { state: 1, created_at: '2026-12-27 15:48:25' },
  ];
  const a = alertsFromHistory(items);
  assert.equal(a.length, 2);
  assert.deepEqual(a[1], [kyivTimeToMs('2026-12-27 18:00:09'), kyivTimeToMs('2026-12-27 18:37:16')]);
  assert.equal(a[0][1] - a[0][0], (45 * 60 + 18) * 1000);
});

const K = kyivTimeToMs, MIN = 60 * 1000;
const hist = [
  [K('2026-12-10 10:00:00'), K('2026-12-10 15:00:00')],   // 5 год, понад 7 днів тому
  [K('2026-12-24 10:00:00'), K('2026-12-24 12:00:00')],   // 2 год
  [K('2026-12-26 10:00:00'), K('2026-12-26 10:30:00')],   // 30 хв
  [K('2026-12-27 08:00:00'), K('2026-12-27 08:40:00')],   // 40 хв
];

test('alertHistoryStats: середня — тривоги, що скінчились за 7 діб', () => {
  const now = K('2026-12-27 12:10:00');
  const { avgMs } = alertHistoryStats(hist, K('2026-12-27 12:00:00'), now);
  assert.equal(avgMs, (120 + 30 + 40) / 3 * MIN);
});

test('alertHistoryStats: «найдовша за …» росте з тривалістю', () => {
  const start = K('2026-12-27 12:00:00');
  // 20 хв — коротша за ранкову, нічого
  assert.equal(alertHistoryStats(hist, start, start + 20 * MIN).longestDays, 0);
  // 45 хв — довша за ранкову (40) і вчорашню (30), довша була 24.12 → 25, 26, 27: за 3 дні
  assert.equal(alertHistoryStats(hist, start, start + 45 * MIN).longestDays, 3);
  // 3 год — довша за 2 год 24.12 → аж до 10.12 (5 год): 27−10 = 17 днів
  assert.equal(alertHistoryStats(hist, start, start + 3 * 60 * MIN).longestDays, 17);
  // 6 год — довша за всі: від першого запису 10.12 включно, 18 днів
  assert.equal(alertHistoryStats(hist, start, start + 6 * 60 * MIN).longestDays, 18);
});

test('alertHistoryStats: перша тривога за сьогодні не «найдовша за сьогодні»', () => {
  const h = [[K('2026-12-26 10:00:00'), K('2026-12-26 12:00:00')]];
  const start = K('2026-12-27 09:00:00');
  assert.equal(alertHistoryStats(h, start, start + 30 * MIN).longestDays, 0);
});

test('longestPeriodText', () => {
  assert.equal(longestPeriodText(1), 'за сьогодні');
  assert.equal(longestPeriodText(2), 'за два дні');
  assert.equal(longestPeriodText(5), 'за п\'ять днів');
  assert.equal(longestPeriodText(7), 'за тиждень');
  assert.equal(longestPeriodText(14), 'за два тижні');
  assert.equal(longestPeriodText(16), 'за 16 днів');
  assert.equal(longestPeriodText(21), 'за три тижні');
  assert.equal(longestPeriodText(22), 'за 22 дні');
  assert.equal(longestPeriodText(10), 'за 10 днів');
  assert.equal(longestPeriodText(45), 'за місяць');
  assert.equal(longestPeriodText(70), 'за два місяці');
  assert.equal(longestPeriodText(200), 'за шість місяців');
  assert.equal(longestPeriodText(400), 'за рік');
  assert.equal(longestPeriodText(1500), 'за чотири роки');
});
