// Пошук адрес: сусідній будинок і станція, що тимчасово не працює.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.location ??= { search: '', hash: '', hostname: 'localhost', href: 'http://localhost/', origin: 'http://localhost', pathname: '/' };
globalThis.document ??= { baseURI: 'http://localhost/', documentElement: { getAttribute: () => null } };
const mem = new Map();
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
  key: i => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
  clear: () => mem.clear(),
};
const read = name => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').replace(/^\uFEFF/, '');
globalThis.fetch = async url => ({ ok: true, json: async () => JSON.parse(read(String(url).split('/').pop())) });

const { state } = await import('../src/core/state.js');
const { nearestHouse, asForHouse, addressDestinations, addressResultsHtml } = await import('../src/features/addressSearch.js');

const { stations } = JSON.parse(read('stations.json'));
state.stationsData = Object.fromEntries(stations.map(s => [s.slug, structuredClone(s)]));
state.alertClosures = [];
await new Promise(done => { addressDestinations('Зарічна, 41', done); });

const H = nums => nums.map(n => ({ lead: n, house: String(n) }));

test('Сусідній будинок: свій бік вулиці, але не далекий, якщо поруч є навпроти', () => {
  assert.equal(nearestHouse(H([39, 42, 46]), 41).lead, 39);
  assert.equal(nearestHouse(H([3, 42]), 41).lead, 42);          // свій бік — аж 3, навпроти — 42
  assert.equal(nearestHouse(H([33, 42]), 41).lead, 33);
  assert.equal(nearestHouse(H([]), 41), null);
});

test('«сусіднього» — лише поруч за номером', () => {
  assert.equal(asForHouse({ lead: 39, house: '39' }, 41), 'як для сусіднього буд. 39');
  assert.equal(asForHouse({ lead: 101, house: '101' }, 41), 'як для буд. 101');
  assert.equal(asForHouse({ lead: 42, house: '42' }, 41), 'як для буд. 42');   // навпроти
});

test('Адреса біля закритої станції веде до найближчої, що працює', () => {
  const s = state.stationsData['G.Slavutych'];
  s.temporarily_closed = true;
  const [closed] = addressDestinations('Зарічна, 41');
  assert.equal(closed.slug, 'G.Osokorky');
  assert.doesNotMatch(addressResultsHtml('Зарічна, 41'), /data-slug="G\.Slavutych"/);
  // Вулиця без номера: діапазони будинків перераховано на станції, що працюють
  const street = addressResultsHtml('вулиця Зарічна');
  assert.match(street, /data-slug="G\.Osokorky"/);
  assert.doesNotMatch(street, /data-slug="G\.Slavutych"|метро далі ніж/);
  // Будинків у базі немає, іншої станції не знаємо — показуємо закриту, але кажемо про це
  assert.match(addressResultsHtml('12-та Абрикосова'), /Славутич[\s\S]*зараз не працює/);

  delete s.temporarily_closed;
  assert.equal(addressDestinations('Зарічна, 41')[0].slug, 'G.Slavutych');
});

/** Станції в HTML пошуку: [slug, чи підсвічено «на іншому березі»]. */
const rows = html => [...html.matchAll(/data-slug="([^"]+)"([\s\S]*?)(?=<div class="search-item |$)/g)]
  .map(([, slug, rest]) => [slug, rest.includes('на іншому березі')]);

test('Станцію на іншому березі підсвічено', () => {
  assert.deepEqual(rows(addressResultsHtml('Никифора Дровняка, 7')),
    [['B.Pochaina', true], ['R.Darnytsia', false], ['R.Livoberezhna', false]]);
  assert.equal(addressDestinations('Никифора Дровняка, 7')[0].other, true);
  // Лівий берег біля мосту Патона
  assert.deepEqual(rows(addressResultsHtml('проспект Соборності, 40')),
    [['R.Hidropark', false], ['R.Dnipro', true], ['R.Livoberezhna', false]]);
  // Гідропарк: людина на острові, позначок немає
  assert.ok(rows(addressResultsHtml('проспект Броварський, 12')).every(([, other]) => !other));
  assert.ok(rows(addressResultsHtml('Хрещатик, 22')).every(([, other]) => !other));
});

test('«Моє місце»: із однойменних вулиць — та, де людина', async () => {
  const { locateToSearch } = await import('../src/features/currentLocation.js');
  let coords;
  Object.defineProperty(globalThis, 'navigator', { configurable: true,
    value: { onLine: true, geolocation: { getCurrentPosition: ok => ok({ coords }) } } });
  globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const btn = { classList: { contains: () => false, add() {}, remove() {} } };
  const at = async (latitude, longitude) => {
    coords = { latitude, longitude };
    const input = { value: '', dispatchEvent() {} };
    await locateToSearch(input, btn);
    // Пошук передає запит малими літерами (search.js)
    const html = addressResultsHtml(input.value.toLowerCase());
    return [input.value, rows(html), html];
  };
  // Деснянських вулиць три, перша за вагою — на Солом'янці; людина на Троєщині
  const [desnianska, near] = await at(50.5185, 30.5765);
  assert.equal(desnianska, 'вулиця Деснянська 20');
  assert.deepEqual(near, [['R.Darnytsia', false], ['R.Chernihivska', false], ['B.Pochaina', true]]);
  // Будинок із такими відстанями не знайшовся — рахуємо від самої людини, «~»
  const [, , html] = await at(50.4606, 30.4656);
  assert.match(html, /вулиця Дегтярівська, 15-Б<\/div>[\s\S]*вихід \d+ · ~/);
});
