// ══ ВИМКНУТИ АНІМАЦІЮ ══
// Клас reduce-motion на <html> прибирає переходи (styles.css, «ВИМКНУТИ АНІМАЦІЮ»).
// Поки людина не змінювала налаштування, воно стежить за системним.

import { getPref, setPref } from '../core/prefs.js';

const root = document.documentElement;
const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');

export function applyReduceMotion() {
  root.classList.toggle('reduce-motion', getPref('reduceMotion'));
}

export function setReduceMotion(on) {
  setPref('reduceMotion', on);
  applyReduceMotion();
}

// Системне налаштування змінили під час роботи — getPref уже поверне нове значення
media?.addEventListener?.('change', applyReduceMotion);

// ══ ПРОЗОРІ ЕЛЕМЕНТИ КЕРУВАННЯ ══
// Клас controls-transparent на <html> робить нижню панель і меню «⋮»
// напівпрозорими (styles/01-map.css, styles/04-favorites.css).

export function applyTransparentControls() {
  root.classList.toggle('controls-transparent', getPref('transparentControls'));
}

export function setTransparentControls(on) {
  setPref('transparentControls', on);
  applyTransparentControls();
}

// ══ ПІДПИСИ В МЕНЮ «⋮» ══
// Клас menu-labels-off на <html> ховає текст біля іконок (styles/07-favorites-settings.css).

export function applyMenuLabels() {
  root.classList.toggle('menu-labels-off', !getPref('menuLabels'));
}

export function setMenuLabels(on) {
  setPref('menuLabels', on);
  applyMenuLabels();
}

// ══ ЗБІЛЬШЕННЯ СТОРІНКИ ДВОМА ПАЛЬЦЯМИ ══
// Типово заборонене (жести карти свої, сторінка не «їде» від випадкового щипка).
// Налаштування «Доступність → Збільшення двома пальцями» дозволяє його: для людей
// зі слабким зором, щоб збільшити текст картки. Над картою щипок і далі масштабує
// лише карту (touch-action: none у .map-viewport).
// Окрім meta viewport, щипок блокує touch-action: pan-x pan-y на html/body —
// тож коли збільшення увімкнене, клас html.page-zoom дозволяє його (styles/01-map.css).
// В APK WebView масштабує лише з android.zoomEnabled у capacitor.config.json.

const VIEWPORT_LOCKED = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
const VIEWPORT_ZOOM   = 'width=device-width, initial-scale=1, viewport-fit=cover';

function _viewportMeta() {
  return document.querySelector('meta[name="viewport"]');
}

export function applyPageZoom() {
  const on = getPref('pageZoom');
  root.classList.toggle('page-zoom', on);
  _viewportMeta()?.setAttribute('content', on ? VIEWPORT_ZOOM : VIEWPORT_LOCKED);
}

/**
 * Повертає сторінку до звичайного масштабу, коли закрилися всі шторки:
 * над картою щипок масштабує карту, тож сама сторінка вже не зменшилася б.
 * Тимчасове maximum-scale=1 змушує браузер скинути масштаб.
 */
export function resetPageZoom() {
  if (!getPref('pageZoom')) return;
  const vv = window.visualViewport;
  if (vv && vv.scale <= 1.01) return;
  const meta = _viewportMeta();
  if (!meta) return;
  meta.setAttribute('content', VIEWPORT_LOCKED);
  setTimeout(applyPageZoom, 300);
}

export function setPageZoom(on) {
  setPref('pageZoom', on);
  applyPageZoom();
}

// iOS Safari сам збільшує сторінку, коли фокус отримує поле з шрифтом менше 16px
// (нотатки розробника, пошук тощо). Коли збільшення дозволене, цей автозум
// «призумлює» картку. Поки поле у фокусі й сторінка не збільшена щипком,
// тимчасово ставимо maximum-scale=1 — автозуму не буде; після виходу з поля
// збільшення двома пальцями знову дозволене.
function _isTextField(el) {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  return !/^(checkbox|radio|range|button|submit|reset|file|color|image|hidden)$/i.test(el.type);
}

document.addEventListener('focusin', (e) => {
  if (!getPref('pageZoom') || !_isTextField(e.target)) return;
  const vv = window.visualViewport;
  if (vv && vv.scale > 1.01) return; // людина вже збільшила — не стрибаємо назад
  _viewportMeta()?.setAttribute('content', VIEWPORT_LOCKED);
}, true);

document.addEventListener('focusout', () => {
  if (!getPref('pageZoom')) return;
  // Фокус може перейти в інше поле — перевіряємо після того, як він осяде
  setTimeout(() => {
    if (_isTextField(document.activeElement)) return;
    applyPageZoom();
  }, 300);
}, true);
