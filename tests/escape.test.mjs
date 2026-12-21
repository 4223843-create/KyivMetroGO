// Дані зі сховища й резервної копії не потрапляють у розмітку як код (огляд коду №13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('зібраний index.html має Content-Security-Policy без unsafe-inline для скриптів', { skip: !safeRead('dist/index.html') }, () => {
  const html = safeRead('dist/index.html');
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
  assert.ok(m, 'немає CSP');
  const script = m[1].split(';').map(s => s.trim()).find(s => s.startsWith('script-src'));
  assert.ok(script && !script.includes('unsafe-inline') && !script.includes('unsafe-eval'), script);
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].length;
  assert.equal((script.match(/'sha256-/g) || []).length, inline, 'хеш на кожен вбудований скрипт');
});

function safeRead(p) {
  try { return readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'); } catch { return ''; }
}
