// ══ СИСТЕМНІ UI-УТИЛІТИ ══
// Відповідальність: налаштування Edge-to-edge для мобільних пристроїв через Capacitor.

import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { StatusBar } from '@capacitor/status-bar';

/**
 * Налаштовує edge-to-edge режим для мобільного додатку.
 * Робить статус-бар повністю прозорим (оверлеєм), щоб макет карти
 * та шторки плавно затікали під системну панель годинника.
 * @returns {Promise<void>}
 */
export async function configureEdgeToEdge() {
  // 1. Якщо це звичайний браузер (не Android/iOS) — просто виходимо, 
  // щоб не викликати помилку "plugin is not implemented on web"
  if (!Capacitor.isNativePlatform()) {
    return; 
  }

  // 2. Якщо це нативний пристрій — налаштовуємо StatusBar
  try {
    // Вмикаємо прозорий оверлей для Android/iOS
    await StatusBar.setOverlaysWebView({ overlay: true });
    
    // Встановлюємо початковий стиль іконок залежно від теми
    await syncSystemBars(document.documentElement.getAttribute('data-theme'));
  } catch (err) {
    console.warn('[KyivMetroGO] StatusBar plugin error:', err);
  }
}

// До версії 140 WebView не вміє показувати сторінку під системними панелями, тож Capacitor
// відсуває її, а тло панелей бере із системної теми (той самий поріг — у SystemBars.java).
const PAGE_UNDER_BARS_WEBVIEW = 140;

/**
 * Стиль іконок системних панелей: за темою застосунку, коли під панелями видно сторінку,
 * і за системною, коли там тло вікна. Інакше темні іконки опиняються на темному тлі.
 * @param {string|null} theme
 * @param {string} [userAgent]
 * @returns {SystemBarsStyle}
 */
export function systemBarsStyleFor(theme, userAgent = navigator.userAgent) {
  const webView = userAgent.match(/Chrome\/(\d+)/);
  if (webView && Number(webView[1]) < PAGE_UNDER_BARS_WEBVIEW) return SystemBarsStyle.Default;
  return theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light;
}

/**
 * Узгоджує системну панель з темою застосунку, зокрема коли тему обрано
 * вручну, всупереч системній. Нативно — колір іконок обох панелей
 * (SystemBars, а не StatusBar: він пам'ятає вибір після повороту екрана); у PWA —
 * meta theme-color (колір статус-бару встановленого застосунку) = фон сторінки.
 * @param {'light'|'dark'} theme
 */
export async function syncSystemBars(theme) {
  if (Capacitor.isNativePlatform()) {
    try {
      await SystemBars.setStyle({ style: systemBarsStyleFor(theme) });
    } catch (err) {
      console.warn('[KyivMetroGO] SystemBars plugin error:', err);
    }
    return;
  }
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (!bg) return;
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => {
    meta.setAttribute('content', bg);
  });
}

const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * Додає стан у History API перед відкриттям шторки.
 * Дозволяє кнопці «назад» на Android закривати шторку замість виходу з додатку.
 */
export function pushSheetHistory() {
  // Нативно «Назад» обробляє App.backButton (спершу закриває шторки), тож запис в
  // історії там зайвий: інакше після закриття шторки ✕ перше «Назад» нічого не робить.
  if (Capacitor.isNativePlatform()) return;
  // На iPhone кнопки «Назад» немає, а зайвий запис вмикає свайп від лівого краю,
  // що відсуває весь екран і показує під ним знімок заставки.
  if (IS_IOS) return;
  if (!history.state?.isSheetOpen) {
    history.pushState({ isSheetOpen: true }, '');
  }
}

/**
 * Знімає запис pushSheetHistory(), коли останню шторку закрили не кнопкою «Назад»
 * (✕, свайп, затемнення). Інакше на Android-PWA перше «Назад» після цього нічого не робить.
 * Після «Назад» запис уже знято (popstate), і history.state його не містить — тоді нічого.
 */
export function popSheetHistory() {
  if (Capacitor.isNativePlatform() || IS_IOS) return;
  if (_ownBack || !history.state?.isSheetOpen) return;
  _ownBack = true;
  history.back();
}

/** Наш history.back() уже викликано, а його popstate ще не прийшов. */
let _ownBack = false;

/** Чи цей popstate — від popSheetHistory(), а не від кнопки «Назад». Викликати раз на подію. */
export function takeOwnBack() {
  const own = _ownBack;
  _ownBack = false;
  return own;
}
