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
  assert.equal(hoistToastText(nums), 'спецпідйомник (виходи 4 і 5),\nзабезпечує часткову доступність');
  assert.equal(hoistToastText([]), 'спецпідйомник (забезпечує часткову доступність)');
});

test('вестибюлі з ліфтом і спецпідйомником', async () => {
  const { accessibleVestibules } = await import('../src/domain/exitAccess.js');
  const s = {
    directions: [
      { exits: [{ id: 'a', positions: [{ wagon: '1', doors: '1' }] }, { id: 'b', positions: [{ isLift: true }] }] },
      { exits: [{ id: 'c', positions: [{ isHoist: true }] }, { id: 'd', positions: [{ isLift: true, closed: true }] }] },
    ],
  };
  assert.deepEqual([...accessibleVestibules(s, false)], ['b']);
  assert.deepEqual([...accessibleVestibules(s, true)].sort(), ['b', 'c']);
  assert.equal(accessibleVestibules({}, true).size, 0);
});
