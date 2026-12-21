import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildExitSearchIndex, matchExitSearch, exitHintText, queryWordsForExits, searchTokens,
} from '../src/data/exitSearch.js';

const data = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8'));

// Те саме розгортання exits_catalog, що в hydrateStations
function hydrated(station) {
  const s = structuredClone(station);
  const cat = s.exits_catalog || {};
  for (const dir of s.directions || []) {
    for (const ex of dir.exits || []) {
      const c = cat[ex.id];
      if (!c) continue;
      ex.label ??= c.label;
      ex.exit_numbers ??= c.exit_numbers;
    }
  }
  return s;
}

const index = new Map(data.stations.map(s => [s.name, buildExitSearchIndex(hydrated(s))]));

function find(query) {
  const words = queryWordsForExits(query);
  const out = [];
  for (const [name, idx] of index) {
    const hit = matchExitSearch(idx, words);
    if (hit) out.push([name, exitHintText(hit)]);
  }
  return out;
}

test('вулиця виходу знаходить станцію з номерами виходів', () => {
  const res = find('палладіна');
  const akadem = res.find(([n]) => n === 'Академмістечко');
  assert.ok(akadem, JSON.stringify(res));
  assert.match(akadem[1], /^виходи 1, 4, 6, 8 · просп\. Академіка Палладіна$/);
});

test('тип вулиці в запиті необовʼязковий, кілька слів шукаються разом', () => {
  assert.ok(find('вул велика васильківська').some(([n]) => n === 'Палац спорту' || n === 'Олімпійська'));
  assert.ok(find('просп бажана 36').some(([, h]) => h.includes('Бажана, 36')));
});

test('підписи виходів теж шукаються, з nbsp і дужками', () => {
  assert.ok(find('dream').length >= 1);
  assert.ok(find('небесної сотні').length >= 1);
  assert.ok(find('хрещатик').some(([, h]) => h.includes('Хрещатик')));
});

test('апостроф у запиті і в даних не заважає', () => {
  assert.ok(find('лукяненка').length >= 1);
  assert.ok(find('лук’яненка').length >= 1);
});

test('рядки з <br> розбиті: підказка — лише рядок зі збігом', () => {
  const hit = find('чистяківська')[0];
  assert.ok(hit);
  assert.ok(!hit[1].includes('<br>'));
  assert.match(hit[1], /вул\. Чистяківська$/);
});

test('зупинка наземного транспорту знаходить станцію з номером виходу', () => {
  const res = find('поліклініка');
  const hit = res.find(([n]) => n === 'Голосіївська');
  assert.ok(hit, JSON.stringify(res));
  assert.equal(hit[1], 'вихід 2 · зупинка Поліклініка');
});

test('зупинку з назвою станції не додаємо', () => {
  const idx = index.get('Деміївська');
  assert.ok(!idx.some(e => /ст\. м\./.test(e.text)), JSON.stringify(idx.map(e => e.text)));
});

test('латинські двійники в українському слові («Житнiй», «Cтанція») шукаються кирилицею', () => {
  assert.deepEqual(searchTokens('Житнiй ринок'), ['житній', 'ринок']);
  assert.deepEqual(searchTokens('Cтанція Оболонь'), ['станція', 'оболонь']);
  assert.deepEqual(searchTokens('ТЦ Dream berry'), ['тц', 'dream', 'berry']);
  assert.deepEqual(searchTokens('Лукʼянівська'), searchTokens("Лук'янівська"));
});

test('збіг у рядку транспорту позначено transport і поступається підпису', () => {
  const index = [
    { text: '🚌 51 Дарницький вокзал', nums: ['3'], tokens: ['51', 'дарницький', 'вокзал'], transport: true },
    { text: 'Вокзал', nums: ['1'], tokens: ['вокзал'], transport: false },
  ];
  assert.equal(matchExitSearch(index, ['вокзал']).text, 'Вокзал');
  assert.equal(matchExitSearch(index.slice(0, 1), ['вокзал']).transport, true);
});
