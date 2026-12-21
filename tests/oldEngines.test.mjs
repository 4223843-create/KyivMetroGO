import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.location ??= { search: '', hash: '', hostname: 'localhost', href: 'http://localhost/' };
const { linkPhones, exitTextHasTransport } = await import('../src/ui/metroMarks.js');

// Safari до 16.4 (iOS 15.0–16.3) не знає lookbehind: один такий вираз у коді —
// і весь скрипт застосунку не запускається.
function walk(dir) {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
  });
}

test('у коді застосунку немає lookbehind у регулярних виразах', () => {
  const bad = [...walk('src'), 'public/sw.js']
    .filter(f => /\(\?<[=!]/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad, []);
});

test('linkPhones: номер на початку, після тексту, і не всередині довшого числа', () => {
  assert.equal(linkPhones('044 238 45 27'), '<a class="exit-tel" href="tel:+380442384527">044 238 45 27</a>');
  assert.equal(linkPhones('виклик 044 238 45 27'), 'виклик <a class="exit-tel" href="tel:+380442384527">044 238 45 27</a>');
  assert.equal(linkPhones('+38 044 238 45 27').includes('href="tel:+380442384527"'), true);
  assert.equal(linkPhones('12044 238 45 27'), '12044 238 45 27');
});

test('exitTextHasTransport: слово «транспорт» лише окремим словом', () => {
  assert.equal(exitTextHasTransport('транспорт до вокзалу'), true);
  assert.equal(exitTextHasTransport('наземний транспорт'), true);
  assert.equal(exitTextHasTransport('транспортна вулиця'), false);
});

test('запасні варіанти: Array.at, structuredClone, AbortSignal.timeout', async () => {
  const saved = { at: Array.prototype.at, clone: globalThis.structuredClone, timeout: AbortSignal.timeout };
  delete Array.prototype.at;
  delete globalThis.structuredClone;
  delete AbortSignal.timeout;
  try {
    await import('../src/core/polyfills.js?old');
    assert.equal([1, 2, 3].at(-1), 3);
    assert.equal([1, 2, 3].at(0), 1);
    assert.equal([].at(-1), undefined);
    const o = { a: [1, { b: 2 }] };
    const c = structuredClone(o);
    assert.deepEqual(c, o);
    assert.notEqual(c.a, o.a);
    assert.ok(AbortSignal.timeout(10) instanceof AbortSignal);
  } finally {
    Object.defineProperty(Array.prototype, 'at', { value: saved.at, configurable: true, writable: true });
    globalThis.structuredClone = saved.clone;
    AbortSignal.timeout = saved.timeout;
  }
});
