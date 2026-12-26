// Береги Дніпра: станція, адреса й точка мають бути на своєму березі, а відстань — через міст.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stationBank, districtBank, pointBank, riverDistance, isOtherBank } from '../src/domain/banks.js';

const read = name => JSON.parse(readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const { stations } = read('stations.json');

test('Берег кожної станції збігається з місцем її виходів', () => {
  for (const s of stations) {
    if (stationBank(s.slug) === 'island') continue;
    for (const v of Object.values(s.exits_catalog || {})) {
      for (const e of v.exit_numbers || []) {
        if (e.coordinates?.length === 2) assert.equal(pointBank(e.coordinates), stationBank(s.slug), `${s.name}, вихід ${e.num}`);
      }
    }
  }
});

test('Берег вулиці — за районом', () => {
  assert.equal(districtBank('Деснянський'), 'left');
  assert.equal(districtBank('Русанівські Сади · Дніпровський'), 'left');
  assert.equal(districtBank('Нижні Сади'), 'left');
  assert.equal(districtBank('Голосіївський'), 'right');
  // Новий район у даних не має мовчки потрапити на правий берег
  const known = new Set(['Дарницький', 'Деснянський', 'Дніпровський', 'Нижні Сади', 'Голосіївський', 'Оболонський',
    'Печерський', 'Подільський', 'Святошинський', "Солом'янський", 'Шевченківський']);
  for (const [name, district] of read('addresses.json').streets) assert.ok(known.has(district.split(' · ').pop()), `${name}: ${district}`);
});

test('Берег точки біля самої води', () => {
  const at = (lat, lon) => pointBank([lon, lat]);
  assert.equal(at(50.4812, 30.5381), 'right');   // вул. Електриків, Рибальський півострів
  assert.equal(at(50.4636, 30.5259), 'right');   // Набережно-Хрещатицька
  assert.equal(at(50.4630, 30.5440), 'left');    // Труханів острів
  assert.equal(at(50.4905, 30.5441), 'left');    // парк «Муромець»
  assert.equal(at(50.4459, 30.5757), 'left');    // Гідропарк
  assert.equal(at(50.3784, 30.5932), 'left');    // вул. Підлипка
  assert.equal(at(50.3891, 30.5734), 'right');   // пл. Михайла Співака
  assert.equal(at(50.3455, 30.5955), 'right');   // Острівна, острів Водників
});

test('На інший берег відстань рахуємо через міст', () => {
  const trukhaniv = [30.5440, 50.4630], poshtova = [30.5253, 50.4592];
  const m = riverDistance(trukhaniv, poshtova);
  assert.ok(m > 1500 && m < 2000, `Парковим мостом ~1,7 км, а не ${Math.round(m)} м`);
  const lisova = [30.6455, 50.4645], darnytsia = [30.6130, 50.4557];
  assert.ok(Math.abs(riverDistance(lisova, darnytsia) - 2500) < 200, 'на одному березі — по прямій');
});

test('Гідропарк не «інший берег» ні для кого, а з острова не позначаємо жодної', () => {
  const pochaina = { slug: 'B.Pochaina', m: 6780 };
  assert.equal(isOtherBank('left', 'B.Pochaina', pochaina), true);
  assert.equal(isOtherBank('left', 'R.Darnytsia', pochaina), false);
  assert.equal(isOtherBank('right', 'R.Hidropark', { slug: 'R.Dnipro', m: 500 }), false);
  assert.equal(isOtherBank('left', 'R.Dnipro', { slug: 'R.Hidropark', m: 90 }), false);
  // Лівий берег біля мосту Патона: Гідропарк найближчий, але це вже не острів
  assert.equal(isOtherBank('left', 'R.Dnipro', { slug: 'R.Hidropark', m: 1990 }), true);
});
