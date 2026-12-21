import test from 'node:test';
import assert from 'node:assert/strict';
import { splitExitTransport, parseTransportLine, normRef } from '../src/domain/signTransport.js';

test('рядок з номерами: вид, номери, напрямок', () => {
  assert.deepEqual(parseTransportLine('🚌 97, 97к у бік ж/м Новобіличі'),
    { kinds: ['bus'], refs: ['97', '97к'], dest: 'у бік ж/м Новобіличі' });
  assert.deepEqual(parseTransportLine('🚊 8 метро Лісова, Дарницький вокзал').refs, ['8']);
});

test('рядки без номерів — як нотатки; решта тексту лишається', () => {
  const r = splitExitTransport('просп. Миколи Бажана, 16–2<br>🚌 у бік правого берега<br>транспорт у бік Броварів<br>Автостанція 🚌 „Дарниця“');
  assert.equal(r.text, 'просп. Миколи Бажана, 16–2<br>Автостанція 🚌 „Дарниця“');
  assert.deepEqual(r.notes, ['🚌 у бік правого берега', 'транспорт у бік Броварів']);
  assert.equal(r.routes.length, 0);
});

test('номер з літерою порівнюється без регістру й абетки', () => {
  assert.equal(normRef('97к'), normRef('97K'));
  assert.equal(normRef('134н'), '134Н');
});
