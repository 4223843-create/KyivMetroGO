// ══ ПОЯС КИЄВА ══
// Окремо від clock.js, без залежностей — щоб domain/ міг брати назву поясу.

let _kyivZone;
/**
 * Назва поясу Києва, яку знає цей рушій: «Europe/Kyiv» (новіші) чи «Europe/Kiev»
 * (Chromium до ~104, старі Safari). undefined — жодної, тоді час телефону.
 */
export function kyivTimeZone() {
  if (_kyivZone !== undefined) return _kyivZone || undefined;
  _kyivZone = null;
  for (const timeZone of ['Europe/Kyiv', 'Europe/Kiev']) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone });
      _kyivZone = timeZone;
      break;
    } catch { /* пояс невідомий — пробуємо наступну назву */ }
  }
  return _kyivZone || undefined;
}
