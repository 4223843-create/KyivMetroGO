import test   from 'node:test';
import assert from 'node:assert/strict';
import { stationChecklist, readSigns, toggleSign } from '../src/domain/devChecklist.js';

test('вихід із кількома мітками — одне сумнівне місце', () => {
  const c = stationChecklist({ exits_catalog: { a: { label: 'ринок', exit_numbers: [
    { num: '10', text: 'вул. Б', source: 'osm', no_photo: true, suspect: 'переплутано' },
    { num: '2', text: 'вул. А' },
  ] } } });
  assert.equal(c.issues, 1);
  assert.deepEqual(c.signKeys, ['a|2', 'a|10']);
  assert.deepEqual(c.vestibules[0].signs[1].tags, ['немає фото', 'підпис з OSM']);
});

test('прихований вестибюль: без табличок для перевірки, підозри лишаються', () => {
  const c = stationChecklist({ exits_catalog: { a: { hidden: true, closed_reason: 'ремонт', exit_numbers: [
    { num: '3', no_photo: true }, { num: '4', suspect: 'номер?' },
  ] } } });
  assert.equal(c.vestibules[0].closed, 'прихований у картці: ремонт');
  assert.deepEqual(c.signKeys, []);
  assert.equal(c.issues, 2);
});

test('позначки табличок: по одній, усі, і назад', () => {
  const keys = ['a|1', 'a|2'];
  const one  = toggleSign(undefined, 'a|1', keys);
  assert.deepEqual(readSigns(one, keys).done, ['a|1']);
  assert.equal(toggleSign(one, 'a|2', keys), 'full');
  assert.deepEqual(readSigns(toggleSign('full', 'a|1', keys), keys).done, ['a|2']);
  assert.equal(toggleSign(one, 'a|1', keys), undefined);
});

test('давній лічильник без виходів не губиться', () => {
  const keys  = ['a|1', 'a|2', 'a|3'];
  const saved = toggleSign({ count: 2, total: 3 }, 'a|1', keys);
  assert.deepEqual(readSigns(saved, keys), { done: ['a|1'], old: 2 });
  assert.deepEqual(readSigns(toggleSign(saved, 'a|1', keys), keys), { done: [], old: 2 });
  assert.deepEqual(readSigns({ count: 3, total: 3 }, keys).done, keys);
});

test('вагони й двері: проблема — не перевірено, «−» і «±»; «+» і галочка — ні', async () => {
  const { rowState, rowIssues } = await import('../src/domain/devChecklist.js');
  const states = [
    {}, { disputeCount: 1 }, { confirmCount: 2, disputeCount: 1 }, { confirmCount: 1 },
    { finalConfirmed: true, disputeCount: 3 },
  ].map(rowState);
  assert.deepEqual(states, ['none', 'minus', 'mixed', 'plus', 'final']);
  assert.deepEqual(rowIssues(states), { none: 1, minus: 1, mixed: 1, total: 3 });
});
