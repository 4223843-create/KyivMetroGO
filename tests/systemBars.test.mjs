// Колір іконок системних панелей у нативному застосунку (src/ui/system.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemBarsStyleFor } from '../src/ui/system.js';

const android = version => `Mozilla/5.0 (Linux; Android 12; wv) AppleWebKit/537.36 Version/4.0 Chrome/${version}.0.0.0 Mobile Safari/537.36`;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

test('сторінка під панелями: іконки за темою застосунку', () => {
  for (const ua of [android(140), android(145), IPHONE]) {
    assert.equal(systemBarsStyleFor('dark', ua), 'DARK');
    assert.equal(systemBarsStyleFor('light', ua), 'LIGHT');
  }
});

test('старий WebView: тло панелей системне, тож іконки за темою системи', () => {
  for (const theme of ['dark', 'light', null]) assert.equal(systemBarsStyleFor(theme, android(139)), 'DEFAULT');
});
