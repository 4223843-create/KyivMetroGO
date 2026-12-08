import test   from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
const { stationIssues } = await import('../src/domain/devIssues.js');

test('кілька міток на виході — один запис', () => {
  const issues = stationIssues({ exits_catalog: { a: { exit_numbers: [
    { num: '2', text: 'вул. Б', source: 'osm', no_photo: true, suspect: 'переплутано' },
    { num: '1', text: 'вул. А' },
  ] } } });
  assert.deepEqual(issues, [
    { title: 'Вихід 2', text: 'вул. Б', suspect: 'переплутано', tags: ['suspect', 'noPhoto', 'osm'] },
  ]);
});

test('прихований вестибюль: «Закрите», а його виходи — лише з підозрами', () => {
  const issues = stationIssues({ exits_catalog: { a: { hidden: true, closed_reason: 'ремонт', exit_numbers: [
    { num: '3', no_photo: true }, { num: '4', needs_check: true, suspect: 'номер?' },
  ] } } });
  assert.deepEqual(issues.map(i => [i.title, i.text, i.tags]), [
    ['Прихований вестибюль, виходи 3, 4', 'ремонт', ['closed']],
    ['Вихід 4', '', ['suspect']],
  ]);
});

test('закрита станція й станція без проблем', () => {
  assert.deepEqual(stationIssues({ temporarily_closed: true }).map(i => i.tags), [['closed']]);
  assert.deepEqual(stationIssues({}), []);
});
