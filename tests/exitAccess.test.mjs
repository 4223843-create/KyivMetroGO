import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exitNumsPhrase, accessExitNums, hoistToastText } from '../src/domain/exitAccess.js';

test('фраза з номерами виходів', () => {
  assert.equal(exitNumsPhrase(['4']), 'вихід 4');
  assert.equal(exitNumsPhrase(['4', '5']), 'виходи 4 і 5');
  assert.equal(exitNumsPhrase(['1', '2', '3']), 'виходи 1, 2 і 3');
});

test('підказка спецпідйомника', () => {
  const nums = accessExitNums([{ num: '4', access: 'hoist' }, { num: '5', access: 'hoist' }, { num: '6' }]);
  assert.deepEqual(nums, ['4', '5']);
  assert.equal(hoistToastText(nums), 'Спецпідйомник (виходи 4 і 5).\nЗабезпечує часткову доступність');
  assert.equal(hoistToastText([]), 'Спецпідйомник (забезпечує часткову доступність)');
});
