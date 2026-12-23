// ══ НАВІГАЦІЯ МІЖ ШТОРКАМИ ══
// Єдине місце, яке відкриває й закриває шторки (.station-sheet). Одночасно
// відкрита лише одна шторка: відкриття нової ховає попередню. Тут же запис в
// історії браузера, щоб «Назад» закривав шторку, і затемнення під шторкою.
// Кнопку «Назад» (Android і браузер) обробляє app.js через hasOpenSheet().
//
// Доступність: відкрита шторка — діалог (role="dialog", aria-modal, назва з
// заголовка), фокус переходить на заголовок і повертається туди, звідки її
// відкрили. Карта й нижня панель під затемненням ховаються від TalkBack/VoiceOver
// (aria-hidden), щоб читач екрана не «провалювався» під шторку. inert не ставимо:
// тап по затемненню шукає станцію під ним через elementFromPoint.

import { animateSheetClose } from './animations.js';
import { pushSheetHistory, popSheetHistory } from './system.js';
import { resetPageZoom }     from './motion.js';
import { withUnsavedCheck }  from '../core/unsavedCheck.js';

const _overlay = () => document.getElementById('sheetOverlay');

/** Те, що лежить під затемненням: карта й нижня панель. */
const BACKGROUND_SELECTORS = ['main', '.bottom-nav-dock'];

/** Куди повернути фокус після закриття (елемент, з якого відкрили першу шторку). */
let _returnFocusTo = null;

function _setBackgroundHidden(hidden) {
  for (const sel of BACKGROUND_SELECTORS) {
    document.querySelectorAll(sel).forEach(el => {
      if (hidden) el.setAttribute('aria-hidden', 'true');
      else el.removeAttribute('aria-hidden');
    });
  }
}

let _titleSeq = 0;

/** role="dialog" + aria-labelledby на заголовок шторки; повертає заголовок. */
function _markDialog(sheetEl) {
  sheetEl.setAttribute('role', 'dialog');
  sheetEl.setAttribute('aria-modal', 'true');
  const title = sheetEl.querySelector('.sheet-station-title, .sheet-sheet-title');
  if (title) {
    if (!title.id) title.id = `sheetTitle${++_titleSeq}`;
    sheetEl.setAttribute('aria-labelledby', title.id);
    if (!title.hasAttribute('tabindex')) title.setAttribute('tabindex', '-1');
  }
  return title;
}

function _focusSheet(sheetEl, title) {
  // Після кадру: вміст шторки часто дорендерюється вже після showSheet
  requestAnimationFrame(() => {
    if (!sheetEl.classList.contains('sheet-open')) return;
    if (sheetEl.contains(document.activeElement)) return;
    (title || sheetEl).focus?.({ preventScroll: true });
  });
}

// ── Фокус не виходить зі шторки ───────────────────────────────
// Tab / Shift+Tab із зовнішньої клавіатури ходять по кнопках відкритої шторки
// по колу, а не тікають на карту під затемненням (як у модальному діалозі).
// Діалог підтвердження поверх шторки має власні кнопки — його не чіпаємо.

const _FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function _trapTab(e) {
  if (e.key !== 'Tab' || e.defaultPrevented) return;
  const sheetEl = getOpenSheet();
  if (!sheetEl || document.querySelector('.global-confirm-overlay')) return;
  const items = [...sheetEl.querySelectorAll(_FOCUSABLE)]
    .filter(el => /** @type {HTMLElement} */ (el).offsetParent !== null || el === document.activeElement);
  if (!items.length) { e.preventDefault(); return; }
  const first = /** @type {HTMLElement} */ (items[0]);
  const last  = /** @type {HTMLElement} */ (items[items.length - 1]);
  const active = document.activeElement;
  const inside = active && sheetEl.contains(active);
  if (e.shiftKey && (!inside || active === first || active === sheetEl)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (!inside || active === last)) { e.preventDefault(); first.focus(); }
}

let _trapInstalled = false;

// ── Наскрізне «Назад» (Linka, 2026-12-15) ─────────────────────
// Кожна шторка, що вміє відкритися знову, реєструє «знімок»: як повернути її
// в теперішній вигляд. Перехід з шторки на іншу кладе знімок попередньої в стек,
// і кнопка «назад» у заголовку (та системна «Назад») відкриває її знову.
// Закрили шторку зовсім (✕, свайп, тап по затемненню) — на мапі з'являється
// кнопка, що повертає останнє вікно разом з його стеком.

/** @typedef {{ id: string, key: string, reopen: () => void }} NavEntry */
/** @type {Map<string, () => (NavEntry|null)>} */
const _snapshots = new Map();
/** @type {NavEntry[]} */
let _stack = [];
/** Знімок відкритої шторки, зроблений при її відкритті. @type {NavEntry|null} */
let _current = null;
/** Останнє закрите вікно і його стек. @type {{ entry: NavEntry, stack: NavEntry[] }|null} */
let _lastClosed = null;
let _restoring = false;
let _restoreTimer = 0;
const STACK_MAX = 20;

const BACK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

/** Стрілка на мапі без кола — як іконки нижньої панелі (Linka). */
const FAB_BACK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

/**
 * Реєструє, як знову відкрити шторку в її теперішньому вигляді.
 * @param {string} sheetId
 * @param {() => ({ key?: string, reopen: () => void }|null)} take
 */
export function registerSheetRestore(sheetId, take) {
  _snapshots.set(sheetId, () => {
    const r = take();
    return r ? { id: sheetId, key: r.key ?? sheetId, reopen: r.reopen } : null;
  });
}

const _take = el => (el?.id && _snapshots.get(el.id)?.()) || null;

/** Наступне відкриття — повернення назад: у стек нічого не кладемо. */
function _markRestoring() {
  _restoring = true;
  clearTimeout(_restoreTimer);
  // Якщо відкриття скасували (діалог незбережених змін) — не лишаємо прапорець навічно
  _restoreTimer = window.setTimeout(() => { _restoring = false; }, 3000);
}

export const canGoBack = () => _stack.length > 0;

/** Наступна шторка відкривається з меню «⋮» (див. openedFromMenu). */
let _menuEntry = null;

/**
 * Наступна шторка відкривається з меню «⋮»: «Назад» у ній знову показує меню
 * (Linka, 2026-12-20).
 * @param {() => void} reopenMenu
 */
export function openedFromMenu(reopenMenu) {
  _menuEntry = { id: '__menu', key: '__menu', reopen: reopenMenu, menu: true };
}

/** Наступне відкриття — інша вкладка тієї ж шторки (Пошук/Маршрут): у стек нічого не кладемо. */
export function markTabSwitch() {
  _markRestoring();
}

/**
 * Шторка змінила вигляд без нового відкриття (картка прибрала позначки виходу або
 * повернула їх): знімок відкритої шторки оновлюється; push — старий іде в стек,
 * тож «назад» поверне попередній вигляд.
 * @param {HTMLElement} sheetEl
 * @param {boolean} push
 */
export function updateNavCurrent(sheetEl, push) {
  if (!sheetEl?.classList.contains('sheet-open')) return;
  _restoring = false;
  if (push && _current) {
    _stack.push(_current);
    if (_stack.length > STACK_MAX) _stack.shift();
  }
  _current = _take(sheetEl);
  _syncBackButtons(sheetEl);
}

/** Повертає попереднє вікно. false — повертатися нікуди. */
export function goBack() {
  const entry = _stack.pop();
  if (!entry) return false;
  if (entry.menu) {
    // Вікно відкрили з меню «⋮»: закриваємо його й знову показуємо меню
    hideSheet(getOpenSheet());
    entry.reopen();
    return true;
  }
  _markRestoring();
  entry.reopen();
  return true;
}

/** Кнопка «назад» у заголовку шторки: створюємо, якщо її ще нема. */
function _ensureBackBtn(sheetEl) {
  const bar = sheetEl.querySelector('.sheet-handle-bar');
  if (!bar) return null;
  let btn = bar.querySelector('.sheet-nav-back');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sheet-action-btn sheet-back-btn sheet-nav-back';
    btn.setAttribute('aria-label', 'Назад');
    btn.innerHTML = BACK_SVG;
    bar.insertBefore(btn, bar.firstChild);
  }
  // Завжди видима й крайня зліва (Linka, 2026-12-19); повертатися нікуди — неактивна
  btn.hidden = false;
  if (bar.firstElementChild !== btn) bar.insertBefore(btn, bar.firstChild);
  if (!btn.dataset.navBound) {
    btn.dataset.navBound = '1';
    btn.addEventListener('click', e => { e.stopPropagation(); withUnsavedCheck(() => goBack()); });
  }
  return btn;
}

function _syncBackButtons(sheetEl) {
  const btn = _ensureBackBtn(sheetEl);
  if (btn) btn.disabled = !canGoBack();
  _syncMapBack();
}

/** Шторка перемалювала шапку (напр. Check-in) — повертаємо кнопку «назад». */
export function syncSheetBack(sheetEl) {
  if (sheetEl?.classList.contains('sheet-open')) _syncBackButtons(sheetEl);
}

/** Кнопка на мапі: повернути останнє закрите вікно. */
function _mapBackBtn() {
  let btn = document.getElementById('navBackFab');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'navBackFab';
    btn.className = 'nav-back-fab';
    btn.setAttribute('aria-label', 'Повернути останнє вікно');
    btn.innerHTML = FAB_BACK_SVG;
    btn.hidden = true;
    btn.addEventListener('click', () => {
      const last = _lastClosed;
      if (!last) return;
      _lastClosed = null;
      _stack = last.stack;
      _markRestoring();
      last.entry.reopen();
      _syncMapBack();
    });
    (document.querySelector('main') || document.body).appendChild(btn);
  }
  return btn;
}

function _syncMapBack() {
  const show = !!_lastClosed && !hasOpenSheet();
  const btn = show ? _mapBackBtn() : document.getElementById('navBackFab');
  if (btn) btn.hidden = !show;
}

/** Відкрита шторка або null. */
export function getOpenSheet() {
  return document.querySelector('.station-sheet.sheet-open');
}

export const hasOpenSheet = () => !!getOpenSheet();

/**
 * Показує шторку, ховаючи інші.
 * @param {HTMLElement} sheetEl
 * @param {...string} extraClasses — напр. 'sheet-fullscreen', 'sheet-scrollable'
 */
export function showSheet(sheetEl, ...extraClasses) {
  if (!sheetEl) return;
  if (!_trapInstalled) { _trapInstalled = true; document.addEventListener('keydown', _trapTab); }
  pushSheetHistory();
  const restoring = _restoring;
  _restoring = false;
  const prev = getOpenSheet();
  const next = _take(sheetEl);
  if (prev && !restoring) {
    // Та сама шторка (картка → інша картка): знімок узятий ще при її відкритті
    const entry = prev === sheetEl ? _current : _take(prev);
    if (entry && !(next && entry.id === next.id && entry.key === next.key)) {
      _stack.push(entry);
      if (_stack.length > STACK_MAX) _stack.shift();
    }
  } else if (!prev && !restoring) {
    // Нове вікно з мапи — попередня історія вже не потрібна; відкрите з меню «⋮» повертає меню
    _stack = _menuEntry ? [_menuEntry] : [];
  }
  _menuEntry = null;
  _current = next;
  _lastClosed = null;
  document.querySelectorAll('.station-sheet.sheet-open').forEach(el => {
    if (el !== sheetEl) el.classList.remove('sheet-open');
  });
  if (!hasOpenSheet()) {
    const active = document.activeElement;
    _returnFocusTo = active && active !== document.body ? active : null;
  }
  sheetEl.classList.add('sheet-open', ...extraClasses);
  _overlay()?.classList.add('overlay-visible');
  const title = _markDialog(sheetEl);
  if (!title && !sheetEl.hasAttribute('tabindex')) sheetEl.setAttribute('tabindex', '-1');
  _setBackgroundHidden(true);
  _syncBackButtons(sheetEl);
  _focusSheet(sheetEl, title);
}

/** Шторки нема — карта знову доступна читачу екрана, фокус повертається. */
export function releaseSheetFocus() {
  if (hasOpenSheet()) return;
  _setBackgroundHidden(false);
  const target = _returnFocusTo;
  _returnFocusTo = null;
  if (target?.isConnected && !target.closest('[hidden]')) target.focus?.({ preventScroll: true });
}

/**
 * Закриває шторку з анімацією; затемнення зникає, якщо інших шторок немає.
 * @param {HTMLElement} sheetEl
 * @param {{ removeClasses?: string[], onClosed?: () => void }} [opts]
 */
export function hideSheet(sheetEl, { removeClasses = [], onClosed } = {}) {
  if (!sheetEl) return;
  // Знімок до анімації: після неї стан шторки вже може бути скинутий
  const closing = _take(sheetEl) || (_current?.id === sheetEl.id ? _current : null);
  const closingStack = _stack;
  animateSheetClose(sheetEl, () => {
    sheetEl.classList.remove('sheet-open', ...removeClasses);
    if (!hasOpenSheet()) {
      _overlay()?.classList.remove('overlay-visible');
      resetPageZoom();
    }
    releaseSheetFocus();
    onClosed?.();
    // onClosed міг одразу відкрити іншу шторку (налаштування → форма правок) — тоді запис лишаємо
    if (!hasOpenSheet()) {
      popSheetHistory();
      _lastClosed = closing ? { entry: closing, stack: closingStack } : null;
      _stack = [];
      _current = null;
    }
    _syncMapBack();
  });
}
