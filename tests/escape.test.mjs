// Дані зі сховища й резервної копії не потрапляють у розмітку як код (огляд коду №13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineTextColor } from '../src/ui/components.js';

test('lineTextColor пропускає лише колір', () => {
  assert.equal(lineTextColor('#d4213d'), lineTextColor('#d4213d'));
  assert.equal(lineTextColor('#8e8e93'), '#8e8e93');
  assert.equal(lineTextColor('var(--text-muted)'), 'var(--text-muted)');
  assert.equal(lineTextColor('rgb(1, 2, 3)'), 'rgb(1, 2, 3)');
  assert.equal(lineTextColor('red"><img src=x onerror=alert(1)>'), 'currentColor');
  assert.equal(lineTextColor('red;background:url(x)'), 'currentColor');
  assert.equal(lineTextColor(undefined), 'currentColor');
});
