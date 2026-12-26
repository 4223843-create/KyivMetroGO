import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.location ??= { search: '', hash: '', hostname: 'localhost', href: 'http://localhost/', origin: 'http://localhost', pathname: '/' };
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
const { exitGroupKey } = await import('../src/domain/checkin.js');
const { setPref } = await import('../src/core/prefs.js');
setPref('checkinByExit', true);

const { stations } = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url)));
state.stationsData = Object.fromEntries(
  (Array.isArray(stations) ? stations : Object.values(stations)).map(s => [s.slug, s]));

const groups = (slug, ids) => ids.map(id => exitGroupKey(slug, id));

test('Check-in за виходами: Деміївська — ескалатор з ескалатором, ліфт з ліфтом', () => {
  const [esc1, lift1, esc2, lift2] = groups('B.Demiivska', ['220-1', '220-2', '220-3', '220-4']);
  assert.equal(esc1, esc2);
  assert.equal(lift1, lift2);
  assert.notEqual(esc1, lift1);
});

test('Check-in за виходами: Голосіївська — 5/4 у парі з 1/1', () => {
  const st = state.stationsData['B.Holosiivska'];
  const ids = st.directions.flatMap(d => d.exits.flatMap(e => e.positions))
    .reduce((m, p) => (m[`${p.wagon}/${p.doors}`] = p.id, m), {});
  assert.equal(exitGroupKey('B.Holosiivska', ids['5/4']), exitGroupKey('B.Holosiivska', ids['1/1']));
  assert.notEqual(exitGroupKey('B.Holosiivska', ids['5/4']), exitGroupKey('B.Holosiivska', ids['5/3']));
});

test('Check-in без групування: кожна позиція окремо', () => {
  setPref('checkinByExit', false);
  const [a, , b] = groups('B.Demiivska', ['220-1', '220-2', '220-3']);
  assert.notEqual(a, b);
  setPref('checkinByExit', true);
});

const { renderStationClock } = await import('../src/sheets/renderStation.js');
state.lineIntervals = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url))).line_intervals;

test('Уночі завжди показує інтервал після відкриття', () => {
  const st = state.stationsData['B.Demiivska'];
  assert.match(renderStationClock(st, new Date(2026, 9, 5, 2, 30)), /Інтервал руху після відкриття/); // понеділок, 02:30
  assert.doesNotMatch(renderStationClock(st, new Date(2026, 9, 5, 12, 0)), /після відкриття/);
});

test('Інтервал є й поза таблицею міста: о 05:50 і після півночі', () => {
  for (const [slug, at] of [['R.Khreshchatyk', new Date(2026, 9, 5, 5, 58)], ['R.Zhytomyrska', new Date(2026, 9, 6, 0, 3)]]) {
    const html = renderStationClock(state.stationsData[slug], at);
    assert.match(html, /хв/, String(at));
    assert.doesNotMatch(html, /Немає даних|після відкриття/, String(at));
  }
});

test('Напрямок інтервалу — за наступною станцією', () => {
  const html = renderStationClock(state.stationsData['R.Khreshchatyk'], new Date(2026, 9, 5, 8, 0));
  assert.match(html, /у бік Арсенальної/);
  assert.match(html, /у бік Театральної/);
  const term = renderStationClock(state.stationsData['R.Akademmistechko'], new Date(2026, 9, 5, 8, 0));
  assert.match(term, /у бік Житомирської/);
});

test('Точні інтервали на всіх лініях', () => {
  for (const slug of ['R.Nyvky', 'B.Lybidska', 'G.Pecherska']) {
    const html = renderStationClock(state.stationsData[slug], new Date(2026, 9, 5, 12, 0));
    assert.match(html, /хв/);
    assert.doesNotMatch(html, /[¼½¾]|хвилин/);
  }
});

const { renderExitRoutes } = await import('../src/sheets/renderStation.js');

test('Транспорт біля виходів: кожен маршрут міського транспорту підписаний', () => {
  const bare = [];
  for (const s of Object.values(state.stationsData)) {
    for (const n of Object.values(s.exits_catalog || {}).flatMap(v => v.exit_numbers || [])) {
      for (const g of renderExitRoutes(s, n.num, n.text).split('<span class="exit-routes-group"').slice(1)) {
        if (!g.includes('exit-route-dest')) bare.push(`${s.slug} ${n.num}`);
        // Переноситься лише назва цілком: кожна — окремою частиною
        for (const [, name] of g.matchAll(/<span class="exit-route-way">([^<]*)<\/span>/g)) {
          assert.ok(!/ \/ |, /.test(name), `${s.slug} ${n.num}: ${name}`);
        }
      }
    }
  }
  assert.deepEqual(bare, []);
});

const { groundStopsReady } = await import('../src/features/stopSearch.js');

test('Рядок «зараз не ходять»: усі номери на місці, напрямок і перший рейс — у підказці', async () => {
  const file = readFileSync(new URL('../public/ground-stops.json', import.meta.url), 'utf8');
  const { fetch } = globalThis;
  globalThis.fetch = async () => ({ ok: true, json: async () => JSON.parse(file) });
  assert.ok(await groundStopsReady());
  globalThis.fetch = fetch;

  const refs = html => [...html.matchAll(/class="exit-route-chip"[^>]*>([^<]*)/g)].map(m => m[1]);
  const count = { night: 0, noon: 0, all: 0 };
  for (const s of Object.values(state.stationsData)) {
    for (const n of Object.values(s.exits_catalog || {}).flatMap(v => v.exit_numbers || [])) {
      const [night, noon] = [new Date(2026, 11, 28, 2, 30), new Date(2026, 11, 28, 12, 0)]   // понеділок
        .map(at => renderExitRoutes(s, n.num, n.text, at));
      assert.deepEqual(refs(night).sort(), refs(noon).sort(), `${s.slug} ${n.num}`);
      count.all += refs(noon).length;
      for (const [when, html] of Object.entries({ night, noon })) {
        // Кнопка «транспорт ⌄» бліда, якщо під нею жоден маршрут зараз не ходить
        const idleAll = html.split('<span class="exit-routes-idle">').slice(1).flatMap(r => refs(r.split('<span class="exit-stop"')[0]));
        const pale = html.includes('exit-more-transport is-idle') || html.includes('has-icons is-idle');
        assert.equal(pale, refs(html).length > 0 && idleAll.length === refs(html).length, `${s.slug} ${n.num} ${when}`);
        if (pale) count[`${when}Pale`] = (count[`${when}Pale`] || 0) + 1;
        for (const row of html.split('<span class="exit-routes-idle">').slice(1).map(r => r.split('<span class="exit-stop"')[0])) {
          const idle = refs(row);
          count[when] += idle.length;
          assert.ok(row.startsWith(`<span class="exit-route-dest">зараз не ${idle.length > 1 ? 'ходять' : 'ходить'}</span>`), row);
          assert.equal(row.split('exit-route-dest').length, 2, 'у рядку немає напрямків');
          for (const ref of idle) {
            assert.match(row, new RegExp(`data-toast="${ref}: [^"\\n]+\\n(?:(?:перший|наступний) ~\\d\\d:\\d\\d|розкладу немає)"`));
          }
        }
      }
    }
  }
  assert.ok(count.night > count.all * 0.8 && count.noon < count.all * 0.2, JSON.stringify(count));
  assert.ok(count.nightPale > 50 && (count.noonPale || 0) < 10, JSON.stringify(count));   // удень — лише маршрути, що їздять у години пік
});

const { renderDirections } = await import('../src/sheets/renderStation.js');

test('Значок ліфта біля вагона: підказка з виходами, де є ліфт на вулицю', () => {
  // Як у застосунку після завантаження: виходи напрямку — з каталогу (data/stations.js)
  const toasts = slug => {
    const s = structuredClone(state.stationsData[slug]);
    for (const ex of s.directions.flatMap(d => d.exits)) ex.exit_numbers = s.exits_catalog[ex.id].exit_numbers;
    return [...renderDirections(s, '#fff').matchAll(/pos-elevator-mark"[^>]*?(?: data-toast="([^"]*)")?>/g)].map(m => m[1] ?? null);
  };
  setPref('accessibility', 'lifts');
  assert.deepEqual([...new Set(toasts('R.Sviatoshyn'))], ['ліфт (вихід 8)', 'ліфт (виходи 1, 2 і 3)']);
  assert.deepEqual([...new Set(toasts('B.Ipodrom'))], ['ліфт (вихід 1)']);
  assert.deepEqual([...new Set(toasts('G.Vyrlytsia'))], [null]);   // «ліфт, далі — сходи» обирає тап
  setPref('accessibility', 'none');
  assert.deepEqual(toasts('R.Sviatoshyn'), []);
});

const { renderServiceNote } = await import('../src/sheets/renderStation.js');

test('Тривога: про поїзди й автобус 1М — лише коли метро ходить, на червоному рівні — якщо мости відкриті', () => {
  state.alertClosures = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url))).alert_closures;
  const note = (level, h, m) => {
    state.airAlert = { level, checkedAt: Date.now() };
    return renderServiceNote(state.stationsData['R.Lisova'], new Date(2026, 11, 26, h, m));
  };
  assert.match(note('yellow', 12, 0), /станція не працює[\s\S]*Поїзди курсують[\s\S]*Автобус 1М/);
  assert.doesNotMatch(note('yellow', 12, 0), /мости/);
  // На червоному рівні поліція може закрити мости
  for (const level of ['red', 'unknown']) {
    assert.match(note(level, 12, 0), /станція не працює[\s\S]*Поїзди курсують[\s\S]*Автобус 1М: [^<]*, якщо мости відкриті</);
    assert.doesNotMatch(note(level, 0, 9), /Автобус 1М|мости/);
  }
  // Останній 1М пішов — лише про поїзди
  assert.match(note('red', 22, 30), /Поїзди курсують лише Академмістечко – Арсенальна</);
  assert.match(note('yellow', 0, 9), /Під час тривоги станція не працює/);
  assert.doesNotMatch(note('yellow', 0, 9), /Автобус 1М|Поїзди курсують/);
  state.airAlert = null;
});

test('Панель годинника під час тривоги: укриття замість «закрита», без поїздів на закриту ділянку', () => {
  state.alertClosures = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url))).alert_closures;
  const clock = (slug, h, m) => renderStationClock(state.stationsData[slug], new Date(2026, 11, 26, h, m));
  assert.match(clock('R.Khreshchatyk', 0, 40), /Станція закрита, відкриється о/);
  assert.match(clock('R.Arsenalna', 23, 40), /у бік Дніпра/);

  state.airAlert = { level: 'red', checkedAt: Date.now() };
  assert.match(clock('R.Khreshchatyk', 0, 40), /Станція працює як укриття, метро відкриється о/);
  assert.doesNotMatch(clock('R.Khreshchatyk', 0, 40), /закрита/);
  assert.match(clock('R.Arsenalna', 23, 40), /у бік Хрещатика/);
  assert.doesNotMatch(clock('R.Arsenalna', 23, 40), /у бік Дніпра/);
  // Уночі метро не ходить: інтервали після відкриття — в обидва боки, як і без тривоги
  assert.match(clock('R.Arsenalna', 3, 0), /після відкриття/);
  assert.doesNotMatch(clock('R.Lisova', 0, 40), /укриття/);   // наземна станція
  state.airAlert = null;
});

const { shortPlace } = await import('../src/ui/metroMarks.js');

test('Скорочення в напрямках: прості слова, але не назви станцій метро', () => {
  assert.equal(shortPlace('площа Космонавтів'), 'пл. Космонавтів');
  assert.equal(shortPlace('у бік площі Перемоги, проспект Науки'), 'у бік пл. Перемоги, просп. Науки');
  assert.equal(shortPlace('метро Площа Українських Героїв'), 'метро Площа Українських Героїв');
  assert.equal(shortPlace('ст. м. «Контрактова площа»'), 'метро Контрактова площа');
  assert.equal(shortPlace('Контрактова площа'), 'Контрактова пл.');
});
