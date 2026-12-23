// ══ UI-ПРИВ'ЯЗКИ ДОДАТКУ ══
// Відповідальність: підключення DOM-кнопок до функцій-обробників.
// Тільки addEventListener. Нуль мережевих запитів, нуль ініціалізації даних.
// Запускається з main.js викликом initAppControls().

import { Capacitor } from '@capacitor/core';
import { App }       from '@capacitor/app';

import { openFavSheet }    from './features/favorites/index.js';
import { openCheckinSheet, updateCheckinDock } from './features/checkin/index.js';
import { openSearchSheet } from './features/search.js';
import { openSettingsSheet } from './features/settings.js';
import { getPref }           from './core/prefs.js';
import {
  closeAllSheets, openAboutSheet
} from './sheets/sheetsManager.js';
import { withUnsavedCheck } from './core/unsavedCheck.js';
import { bus } from './core/eventBus.js';
import { state } from './core/state.js';
import { pushSheetHistory, takeOwnBack } from './ui/system.js';
import { hasOpenSheet, canGoBack, goBack, openedFromMenu } from './ui/sheetNav.js';
import { showToast }        from './ui/toast.js';
import { openDevMenuSheet } from './features/devHooks.js';

// ── Dropdown меню ──────────────────────────────────────────────
const menuBtn  = document.getElementById('menuBtn');
const dropMenu = document.getElementById('dropMenu');

function closeDropMenu() {
  dropMenu.classList.remove('show');
  dropMenu.hidden = true;
}

function openDropMenu() {
  updateCheckinDock();
  dropMenu.classList.add('show');
  dropMenu.hidden = false;
}

/** Пункт меню «⋮»: закрити меню й відкрити вікно, з якого «Назад» поверне меню. */
function _fromMenu(open) {
  closeDropMenu();
  openedFromMenu(openDropMenu);
  open();
}

// ── Помилка запису на пристрій ─────────────────────────────────
// Storage пише у фоні; якщо запис не вдався, користувач має про це знати.
let _writeFailShown = false;
export const showWriteFailToast = () => showToast('Не вдалося зберегти зміни на пристрої');

// ── Кнопка «Назад» ────────────────────────────────────────────
// Нативний Android: апаратна кнопка через @capacitor/app.
//   Пріоритет: закрити відкриту шторку → вийти з додатку.
//   canGoBack враховує pushSheetHistory() — тому перевіряємо шторки першими,
//   а не покладаємось на canGoBack як основний сигнал.
//
// Веб / PWA: браузерна кнопка «Назад» або свайп → popstate.
//   На нативному popstate НЕ реєструємо: Capacitor може тригерити обидві події
//   одночасно, що призводить до подвійного виклику closeAllSheets.

// Незбережені правки у формі — «Назад» питає, як і ✕, а не викидає їх мовчки.
function closeSheetsOnBack() {
  const feedbackOpen = document.getElementById('feedbackSheet')?.classList.contains('sheet-open');
  if (feedbackOpen && state.hasUnsavedFeedback) {
    // На вебі popstate вже з'їв запис історії — повертаємо його на випадок «Скасувати»
    if (!Capacitor.isNativePlatform()) pushSheetHistory();
    bus.emit('feedback:close');
    return;
  }
  // Є попереднє вікно — «Назад» повертає до нього, як кнопка в заголовку
  if (canGoBack()) {
    if (!Capacitor.isNativePlatform()) pushSheetHistory();
    withUnsavedCheck(() => goBack());
    return;
  }
  closeAllSheets(true);
}

// ── «Вибране при запуску» — і при поверненні з фону ─────────────
// bootstrap() (main.js) виконує це лише один раз, при справжньому холодному
// старті. Але стандартний сценарій на iOS — згорнути застосунок (не закрити),
// а потім розгорнути; JS-контекст при цьому не перестворюється, тож bootstrap()
// повторно не запускається. Тому додатково слухаємо повернення з фону:
// нативно — подію 'resume' з @capacitor/app, у вебі/PWA — visibilitychange.
// Відкриваємо тільки якщо жодної шторки ще не відкрито, щоб не перебивати
// поточний перегляд станції/пошуку/налаштувань.
const sheetOverlay = document.getElementById('sheetOverlay');

function _maybeOpenFavOnResume() {
  if (!getPref('startOnFav')) return;
  if (sheetOverlay?.classList.contains('overlay-visible')) return;
  openFavSheet();
}

let _started = false;

/** Підключає кнопки, меню, «Назад» і повернення з фону. Повторний виклик нічого не робить. */
export function initAppControls() {
  if (_started) return;
  _started = true;

  // ── Bottom bar ─────────────────────────────────────────────────
  document.getElementById('favListBtn')?.addEventListener('click', openFavSheet);
  document.getElementById('searchBtnTop')?.addEventListener('click', () => openSearchSheet());

  // ── Меню розробника (плаваюча кнопка зверху карти) ──────────────
  // Видимість кнопки виставляється з main.js ПІСЛЯ Storage.init() —
  // тут, у initAppControls(), Storage ще не завантажений, тож
  // isDevMode() тут завжди хибно повернув би false.
  document.getElementById('devMenuBtn')?.addEventListener('click', openDevMenuSheet);

  if (menuBtn && dropMenu) {
    menuBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      updateCheckinDock();
      const willShow = !dropMenu.classList.contains('show');
      dropMenu.classList.toggle('show', willShow);
      dropMenu.hidden = !willShow;
    });

    document.addEventListener('click', e => {
      if (!dropMenu.contains(e.target) && !menuBtn.contains(e.target)) closeDropMenu();
    });

    document.getElementById('settingsItem')?.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      _fromMenu(() => openSettingsSheet());
    });

    document.getElementById('checkinBtn')?.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      _fromMenu(() => openCheckinSheet());
    });

    document.getElementById('aboutItem')?.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      closeDropMenu();
      withUnsavedCheck(() => {
        document.getElementById('feedbackSheet')?.classList.remove('sheet-open');
        openedFromMenu(openDropMenu);
        openAboutSheet();
      });
    });
  }

  /** Відкрите меню «⋮» закриваємо першим. true — закрили. */
  function _closeDropMenuOnBack() {
    const dropMenu = document.getElementById('dropMenu');
    if (!dropMenu || dropMenu.hidden) return false;
    closeDropMenu();
    return true;
  }

  bus.on('storage:write-failed', () => {
    if (_writeFailShown) return;     // одне повідомлення на сесію, а не на кожен ключ
    _writeFailShown = true;
    showWriteFailToast();
  });

  // Офіційні дані змінились після правки людини — правку прибрано, кажемо про це
  bus.on('local-edits:superseded', ({ stations }) => {
    showToast(stations.length === 1
      ? `Дані станції ${stations[0]} оновлено, ваші правки замінено`
      : `Дані станцій оновлено, ваші правки замінено: ${stations.join(', ')}`, 5000);
  });

  // Рядки-кнопки з розмітки (div role="button": пошук, адреси, зупинки) —
  // Enter і пробіл натискають їх, як справжню кнопку (огляд коду №21)
  document.addEventListener('keydown', e => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.defaultPrevented) return;
    const el = /** @type {HTMLElement} */ (e.target);
    if (el?.getAttribute?.('role') !== 'button' || el.tagName === 'BUTTON' || el.tagName === 'A') return;
    e.preventDefault();
    el.click();
  });

  // Escape на клавіатурі (зокрема зовнішній до планшета) — як «Назад», але не
  // поверх діалогу підтвердження: той закривається своїми кнопками.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (document.querySelector('.global-confirm-overlay')) return;
    if (_closeDropMenuOnBack()) { e.preventDefault(); return; }
    if (!hasOpenSheet()) return;
    e.preventDefault();
    closeSheetsOnBack();
  });

  if (Capacitor.isNativePlatform()) {
    // Системна «Назад» на Android — як Escape: спершу діалог і меню «⋮», а вже
    // потім шторки й вихід із застосунку (огляд коду №16)
    App.addListener('backButton', ({ canGoBack }) => {
      const confirmOverlay = document.querySelector('.global-confirm-overlay');
      if (confirmOverlay) {
        // «Скасувати», якщо діалог його має; інакше діалог закривається лише своїми кнопками
        /** @type {HTMLElement|null} */ (confirmOverlay.querySelector('#confirmCancel'))?.click();
        return;
      }
      if (_closeDropMenuOnBack()) return;
      if (hasOpenSheet()) {
        closeSheetsOnBack();
      } else if (canGoBack) {
        window.history.back();
      } else {
        App.exitApp();
      }
    });
  } else {
    window.addEventListener('popstate', () => {
      if (takeOwnBack()) {
        // Шторку закрив сам застосунок. Поки history.back() ішов, могла відкритися інша
        // (пошук → картка станції): її не закриваємо, а повертаємо їй запис в історії
        if (hasOpenSheet()) pushSheetHistory();
        return;
      }
      if (hasOpenSheet()) {
        closeSheetsOnBack();
      }
    });
  }

  if (Capacitor.isNativePlatform()) {
    App.addListener('resume', _maybeOpenFavOnResume);
  } else {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') _maybeOpenFavOnResume();
    });
  }
}
