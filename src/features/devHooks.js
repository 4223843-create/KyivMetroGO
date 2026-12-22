// ══ ТОЧКИ ВХОДУ В РЕЖИМ РОЗРОБНИКА ══
// devmode.js (нотатки, підтвердження, фото, синхронізація) і меню розробника
// звичайному користувачу не потрібні, тому завантажуються динамічним import()
// лише коли режим розробника увімкнено. Решта застосунку викликає ці функції;
// поки режим вимкнено, вони нічого не завантажують.
//
// __PLAY_BUILD__ (define у vite.config.js) стоїть просто перед кожним import():
// константу з іншого модуля (DEV_MODE_AVAILABLE) збирач підставляє запізно, і файли
// розробника потрапили б у збірку для Google Play. Це перевіряє check.yml.

import { isDevMode, toggleDevMode } from './devFlags.js';
import { STORAGE_KEYS, Storage }     from '../core/storage.js';

let _mod     = null;
let _promise = null;

/** Завантажує devmode.js (один раз). */
function loadDevMode() {
  if (__PLAY_BUILD__) return Promise.reject(new Error('dev mode unavailable'));
  _promise ??= import('./devmode.js')
    .then(m => (_mod = m))
    .catch(err => { _promise = null; throw err; });
  return _promise;
}

/** Викликає fn(devmode) одразу, якщо модуль уже є, інакше після завантаження. */
function _withDev(fn) {
  if (_mod) { fn(_mod); return; }
  loadDevMode().then(fn).catch(err => console.warn('[devHooks] devmode.js не завантажився:', err));
}

/** Кнопки розробника в рядках картки станції. */
export function attachDevModeUI(container, slug) {
  if (isDevMode()) _withDev(m => m.attachDevModeUI(container, slug));
}

/** Кнопка нотатки до станції в шапці картки (ховається, коли режим вимкнено). */
export function setupDevStationNoteButton(sheet, slug, lineColor) {
  if (_mod || isDevMode()) {
    _withDev(m => m.setupDevStationNoteButton(sheet, slug, lineColor));
    return;
  }
  sheet.querySelector('#devStationNoteBtn')?.classList.add('is-hidden');
  sheet.querySelector('#devStationPhotoBtn')?.classList.add('is-hidden');
}

export function closeAllDevPanels() {
  _mod?.closeAllDevPanels();
}

/** Плаваюча кнопка меню розробника над картою. */
export function updateDevMenuButtonVisibility() {
  document.getElementById('devMenuBtn')?.classList.toggle('is-hidden', !isDevMode());
  if (isDevMode()) _withDev(m => m.updateDevMenuButtonVisibility());
}

/** Меню розробника (окремий файл збірки разом із devmode.js). */
export function openDevMenuSheet() {
  if (__PLAY_BUILD__) return;
  import('../sheets/devMenuSheet.js')
    .then(m => m.openDevMenuSheet())
    .catch(err => console.warn('[devHooks] меню розробника не завантажилось:', err));
}

/**
 * П'ять швидких дотиків по нижній частині About-шторки вмикають чи вимикають
 * режим розробника. Викликається один раз, коли шторка створюється.
 */
export function setupDevModeTapCounter(aboutSheet) {
  if (__PLAY_BUILD__) return;
  if (isDevMode()) _withDev(m => m.attachAboutSheet(aboutSheet));

  const trigger = aboutSheet.querySelector('.about-footer') ||
                  aboutSheet.querySelector('.about-subtitle') ||
                  aboutSheet.querySelector('.sheet-handle-bar');
  if (!trigger) return;

  let taps = 0;
  let tapTimer = null;

  trigger.addEventListener('click', () => {
    taps++;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => {
      if (taps >= 5) {
        const active = toggleDevMode();
        document.getElementById('devMenuBtn')?.classList.toggle('is-hidden', !active);
        _withDev(m => {
          m.attachAboutSheet(aboutSheet);
          m.showDevModeToast(active);
          m.updateDevMenuButtonVisibility();
        });
      }
      taps = 0;
    }, 400);
  });
}

/**
 * Емуляція стану з меню розробника: після перезапуску дозаповнює підставні дані
 * й показує смужку «Повернути». Без активної емуляції нічого не завантажує.
 */
export async function runEmulationStartup() {
  if (__PLAY_BUILD__) return;
  let note = null;
  try { note = sessionStorage.getItem('metro_emu_note'); } catch { /* немає sessionStorage */ }
  const active = note || Storage.get(STORAGE_KEYS.DEV_EMU_PROFILE)
    || Storage.get(STORAGE_KEYS.DEV_EMU_SNAPSHOT) || Storage.get(STORAGE_KEYS.DEV_EMU_CLOCK) 
    || Storage.get(STORAGE_KEYS.DEV_EMU_STATIONS_OPEN) || Storage.get(STORAGE_KEYS.DEV_EMU_EXITS_OPEN);
  if (!active) return;
  try {
    const m = await import('./devEmulation.js');
    m.onStartup();
  } catch (err) {
    console.warn('[devHooks] devEmulation.js не завантажився:', err);
  }
}
