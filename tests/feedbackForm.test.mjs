// Форма правок: зміни діють лише після «Застосувати», а пара дверей рухається разом.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stepMainDoor, parseDoorValues, extractFinalValues } from '../src/features/feedback/fbUtils.js';

globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.location ??= { search: '', hash: '', hostname: 'localhost', href: 'http://localhost/', origin: 'http://localhost', pathname: '/' };
const mem = new Map();
globalThis.localStorage ??= {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
  key: i => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
  clear: () => mem.clear(),
};

const data = JSON.parse(readFileSync(new URL('../public/stations.json', import.meta.url), 'utf8'));
const SLUG = 'R.Lisova';

/** Значення позиції після кроку перших дверей чи вагона: «вагон / двері». */
function step(wagon, doors, field, delta) {
  const v = extractFinalValues({ ...stepMainDoor(parseDoorValues(wagon, doors), field, delta), isClosed: false });
  return `${v.finalW} / ${v.finalD}`;
}

test('крок перших дверей: пара лишається парою сусідніх', () => {
  assert.equal(step('3', '1-2', 'd', 1), '3 / 2-3');
  assert.equal(step('3', '2-3', 'd', -1), '3 / 1-2');
  assert.equal(step('3', '3-4', 'd', 1), '3, 4 / 4, 1');     // стик вагонів
  assert.equal(step('3', '1-2', 'w', 1), '4 / 1-2');
  assert.equal(step('5', '3-4', 'd', 1), '5 / 3-4');         // кінець поїзда
  assert.equal(step('3', '1-3', 'd', 1), '3 / 2-4');
  assert.equal(step('3', '2-4', 'd', 1), '3 / 2-4');         // троє дверей не виходять за вагон
  assert.equal(step('3', '2', 'd', 1), '3 / 3');
  assert.equal(step('3', '4', 'd', 1), '3 / 4');
});

test('недоступний вихід: повернення діє лише після «Застосувати»', async () => {
  const { Storage, STORAGE_KEYS } = await import('../src/core/storage.js');
  await Storage.init?.();
  const { setPref }    = await import('../src/core/prefs.js');
  const localEdits     = await import('../src/data/localEdits.js');
  const stations       = await import('../src/data/stations.js');
  const { state }      = await import('../src/core/state.js');
  const { fbState, initFeedbackState, computeIsDirty } = await import('../src/features/feedback/fbState.js');
  const { submitFeedback } = await import('../src/features/feedback/fbApi.js');
  setPref('localOnlyFeedback', true);
  localEdits.initLocalEdits();
  stations.hydrateStations(structuredClone(data));
  const stored = () => Object.values(JSON.parse(Storage.get(STORAGE_KEYS.LOCAL_EDITS) || '{}')[SLUG] || {});
  const { wagon, doors } = state.stationsData[SLUG].positions[0];

  initFeedbackState(SLUG);
  fbState.current[0].isClosed = true;
  await submitFeedback();
  assert.equal(stored()[0]?.closed, true, 'позначку збережено');

  // Повернули у формі, але не зберегли
  initFeedbackState(SLUG);
  assert.equal(fbState.original[0].isClosed, true);
  fbState.current[0].isClosed = false;
  assert.equal(computeIsDirty(), true, 'є що зберігати');
  assert.equal(stored()[0]?.closed, true, 'до «Застосувати» правка на місці');

  await submitFeedback();
  assert.deepEqual(stored(), [], 'після «Застосувати» правки немає');
  assert.equal(state.stationsData[SLUG].positions[0].wagon, wagon);
  assert.equal(state.stationsData[SLUG].positions[0].doors, doors);

  // Повернули й водночас змінили двері
  initFeedbackState(SLUG);
  fbState.current[0].isClosed = true;
  await submitFeedback();
  initFeedbackState(SLUG);
  fbState.current[0].isClosed = false;
  fbState.current[0].wMain = Number(wagon) === 5 ? 4 : 5;
  await submitFeedback();
  assert.equal(stored().length, 1);
  assert.ok(!stored()[0].closed);
  assert.equal(stored()[0].wagon, String(fbState.current[0]?.wMain ?? (Number(wagon) === 5 ? 4 : 5)));
  localEdits.clearAllLocalEdits();
});

test('доданий вихід: зміна дверей його не губить, «недоступний» — прибирає', async () => {
  const localEdits     = await import('../src/data/localEdits.js');
  const { state }      = await import('../src/core/state.js');
  const { fbState, initFeedbackState } = await import('../src/features/feedback/fbState.js');
  const { submitFeedback } = await import('../src/features/feedback/fbApi.js');
  localEdits.applyLocalLayer();
  const positions = () => state.stationsData[SLUG].positions;
  const n = positions().length;

  initFeedbackState(SLUG);
  fbState.current[n] = { ...parseDoorValues('2', '3'), isClosed: false, isNew: true, dir: state.stationsData[SLUG].directions[0].from };
  fbState.labels[n] = 'новий';
  await submitFeedback();
  assert.equal(positions().length, n + 1);

  initFeedbackState(SLUG);
  fbState.current[n].dMain = 4;
  await submitFeedback();
  assert.equal(positions().length, n + 1, 'вихід зник після зміни дверей');
  assert.deepEqual([positions()[n].wagon, positions()[n].doors, positions()[n].exit], ['2', '4', 'новий']);

  initFeedbackState(SLUG);
  fbState.current[n].isClosed = true;
  await submitFeedback();
  assert.equal(positions().length, n);
  assert.equal(localEdits.hasLocalEdits(), false);
});
