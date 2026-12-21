// ══ ЗАПАСНІ ВАРІАНТИ ДЛЯ СТАРИХ РУШІЇВ ══
// Збірка заявляє Chromium 90 (Android WebView, capacitor.config.json) і Safari 15,
// а частини нових API там немає (огляд коду №14):
//   Array.prototype.at — Chrome 92, Safari 15.4
//   structuredClone    — Chrome 98, Safari 15.4
//   AbortSignal.timeout — Chrome 103, Safari 16
// Підключається першим у main.js. Пояс «Europe/Kyiv» — kyivTimeZone() у core/kyivZone.js.

if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, 'at', {
    configurable: true, writable: true,
    value(n) {
      const i = Math.trunc(n) || 0;
      return this[i < 0 ? this.length + i : i];
    },
  });
}

if (typeof globalThis.structuredClone !== 'function') {
  // Застосунок клонує лише прості дані з JSON (станції, стан форми)
  globalThis.structuredClone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
}

if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout !== 'function') {
  AbortSignal.timeout = ms => {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(new DOMException('TimeoutError', 'TimeoutError')), ms);
    return ctrl.signal;
  };
}
