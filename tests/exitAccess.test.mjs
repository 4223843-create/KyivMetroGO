import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exitNumsPhrase, accessExitNums, hoistToastText, liftToastText } from '../src/domain/exitAccess.js';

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
  // Два вестибюлі, вихід 2 у даних перший (Лівобережна): номери за зростанням
  assert.equal(hoistToastText(['2', '1']), 'спецпідйомник (виходи 1 і 2),\nзабезпечує часткову доступність');
  assert.equal(exitNumsPhrase(['10', '9', '2']), 'виходи 2, 9 і 10');
});

test('підказка ліфта з номерами виходів, де є ліфт на вулицю', () => {
  const exits = [{ num: '7' }, { num: '8', access: 'lift' }, { num: '9', access: 'hoist' }];
  assert.deepEqual(accessExitNums(exits, 'lift'), ['8']);
  assert.equal(liftToastText({}, ['8']), 'ліфт (вихід 8)');
  assert.equal(liftToastText({}, ['3', '1', '2']), 'ліфт (виходи 1, 2 і 3)');
  // Вихід 1 Іподрому записано у двох вестибюлях — на мапі він один
  assert.equal(liftToastText({}, ['1', '1']), 'ліфт (вихід 1)');
  assert.equal(exitNumsPhrase([]), '');
});

test('підказка ліфта: «далі — сходи», де він веде лише до вестибюля', () => {
  assert.equal(liftToastText({ lift_then_stairs: true }), 'ліфт, далі — сходи');
  assert.equal(liftToastText({}), 'ліфт');
  assert.equal(liftToastText(undefined), 'ліфт');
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

test('рядок під назвою станції: ліфт, ескалатор, сходи', async () => {
  const { stationAccessText } = await import('../src/domain/exitAccess.js');
  const st = (escalator, pos = {}) => ({ escalator, directions: [{ exits: [{ id: 'a', positions: [pos] }] }] });
  assert.equal(stationAccessText(st(true, { isLift: true }), false), 'ліфт, ескалатор');
  assert.equal(stationAccessText(st(false, { isLift: true }), true), 'ліфт, сходи');
  assert.equal(stationAccessText(st(true), false), 'ескалатор');
  assert.equal(stationAccessText(st(false), true), 'сходи');
  assert.equal(stationAccessText(st(false, { isHoist: true }), true), 'спецпідйомник, сходи');
  assert.equal(stationAccessText(st(true, { isHoist: true }), true), 'спецпідйомник, ескалатор');
  assert.equal(stationAccessText(st(false, { isHoist: true }), false), 'сходи');
  assert.equal(stationAccessText(st(false, { isLift: true, closed: true }), false), 'сходи');
  assert.equal(stationAccessText({ ...st(true, { isHoist: true }), escalator_note: 'лише до платформи' }, true), 'спецпідйомник, ескалатор (лише до платформи)');
  assert.equal(stationAccessText({ ...st(true, { isLift: true }), stairs: true }, false), 'ліфт, сходи, ескалатор');
  // ліфт лише до вестибюля, а з нього на вулицю сходи
  assert.equal(stationAccessText({ ...st(false, { isLift: true }), lift_then_stairs: true }, false), 'ліфт, далі — сходи');
  assert.equal(stationAccessText({ ...st(true, { isLift: true }), lift_then_stairs: true }, true), 'ліфт, ескалатор, далі — сходи');
  assert.equal(stationAccessText({ ...st(false, { isLift: true, closed: true }), lift_then_stairs: true }, false), 'сходи');
  // стара збережена копія даних без поля escalator
  assert.equal(stationAccessText(st(undefined), false), '');
  assert.equal(stationAccessText(st(undefined, { isLift: true }), false), 'ліфт');
});
