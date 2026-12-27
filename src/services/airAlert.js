// ══ СТАН ПОВІТРЯНОЇ ТРИВОГИ В КИЄВІ ══
// Поки застосунок на екрані, раз на 30 с питаємо, чи є тривога, і з якої причини.
// Джерело — відкритий API «Київ Цифровий». У застосунку Android/iOS читаємо його
// напряму (CapacitorHttp, без обмежень CORS), у PWA — через нашу функцію на Vercel
// (api/air-alert.js), бо kyiv.digital не дозволяє читати себе зі сторінок інших сайтів.
// Коли стан змінюється, оновлюємо карту й відкриту картку.

import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { state } from '../core/state.js';
import { bus }   from '../core/eventBus.js';
import { alertLevel, currentAlertLevel, staleAlertSince, kyivTimeToMs, alertsFromHistory } from '../domain/airAlert.js';

const DIRECT_URL = 'https://kyiv.digital/open-api/air-alert/state';
const PROXY_URL  = 'https://kyiv-metro-go.vercel.app/api/air-alert';
const POLL_MS    = 30 * 1000;
const TIMEOUT_MS = 10 * 1000;
// Останній відомий стан — щоб і після перезапуску без мережі знати, що була тривога
const LAST_KEY   = 'metro_air_alert_last';
// Історія тривог — для середньої тривалості й «найдовша за …» у розгорнутій плашці.
// Беремо раз на тривогу: для порівняння потрібні лише ті, що вже скінчились.
const HISTORY_DIRECT_URL = 'https://kyiv.digital/open-api/air-alert/history';
const HISTORY_PROXY_URL  = 'https://kyiv-metro-go.vercel.app/api/air-alert-history';
const HISTORY_KEY        = 'metro_air_alert_history';
const HISTORY_RETRY_MS   = 2 * 60 * 1000;   // у API ліміт 5 запитів на хвилину

function _saveLast() {
  try { localStorage.setItem(LAST_KEY, JSON.stringify(state.airAlert)); } catch { /* немає сховища */ }
}
function _loadLast() {
  try {
    const a = JSON.parse(localStorage.getItem(LAST_KEY) || 'null');
    if (a && Number.isFinite(a.checkedAt) && (a.level === null || typeof a.level === 'string')) state.airAlert = a;
  } catch { /* зіпсований запис — як нема */ }
}

function _loadHistory() {
  try {
    const h = JSON.parse(localStorage.getItem(HISTORY_KEY) || 'null');
    if (h && Number.isFinite(h.fetchedAt) && Array.isArray(h.alerts)) state.airAlertHistory = h;
  } catch { /* зіпсований запис — як нема */ }
}

async function _getJson(directUrl, proxyUrl) {
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.get({
      url: directUrl, headers: { Accept: 'application/json' },
      connectTimeout: TIMEOUT_MS, readTimeout: TIMEOUT_MS,
    });
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(proxyUrl, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

let _historyTriedAt = 0;
/** Під час тривоги — історія, якщо її ще не брали після початку цієї тривоги. */
async function _refreshHistory() {
  const a = state.airAlert;
  if (!a?.level || !Number.isFinite(a.startedAt)) return;
  if ((state.airAlertHistory?.fetchedAt || 0) >= a.startedAt) return;
  if (Date.now() - _historyTriedAt < HISTORY_RETRY_MS) return;
  _historyTriedAt = Date.now();
  try {
    const items = (await _getJson(HISTORY_DIRECT_URL, HISTORY_PROXY_URL))?.items;
    if (!Array.isArray(items) || !items.length) throw new Error('bad payload');
    state.airAlertHistory = { fetchedAt: Date.now(), alerts: alertsFromHistory(items) };
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(state.airAlertHistory)); } catch { /* немає місця */ }
    bus.emit('air-alert:history');
  } catch {
    // Не вийшло — плашка просто без цих рядків, спробуємо за кілька хвилин
  }
}

async function _fetchCurrent() {
  return (await _getJson(DIRECT_URL, PROXY_URL))?.current;
}

let _timer = null;
let _override;    // емуляція в меню розробника: null | 'yellow' | 'red' | 'stale'; undefined — справжні дані
let _lastShown;   // стан (рівень і «немає свіжих даних»), з яким востаннє малювали
let _inFlight = false;

const _viewKey = () => `${currentAlertLevel()}|${staleAlertSince() ? 'stale' : ''}`;

function _notifyIfChanged() {
  const key = _viewKey();
  if (key === _lastShown) return;
  _lastShown = key;
  bus.emit('air-alert:changed', { level: currentAlertLevel() });
}

/** Один запит стану. Помилка не скидає останній відомий стан, доки він не застаріє. */
async function refreshAirAlert() {
  // Емуляція — одразу, навіть поки справжній запит ще не повернувся
  // (інакше перемикач у меню розробника міг не спрацювати)
  if (_override !== undefined) {
    state.airAlert = _override === 'stale'
      // Тривога була 5 хв тому, а оновити не вдається
      ? { level: 'red', checkedAt: Date.now() - 5 * 60 * 1000 }
      // Емуляція: тривога почалась 25 хв тому
      : { level: _override, checkedAt: Date.now(), startedAt: _override ? Date.now() - 25 * 60 * 1000 : null };
    _notifyIfChanged();
    _refreshHistory();
    return;
  }
  if (_inFlight) return;
  _inFlight = true;
  try {
    const cur = await _fetchCurrent();
    if (_override !== undefined) return;   // поки чекали, увімкнули емуляцію
    if (!cur || (cur.state !== 0 && cur.state !== 1)) throw new Error('bad payload');
    const level = alertLevel(cur.state, Array.isArray(cur.causes) ? cur.causes : []);
    state.airAlert = { level, checkedAt: Date.now(), startedAt: level ? kyivTimeToMs(cur.created_at) : null };
    _saveLast();
  } catch {
    // Мережі немає або API не відповідає: старий стан згасне сам через ALERT_STALE_MS
  } finally {
    _inFlight = false;
    _notifyIfChanged();
  }
  _refreshHistory();
}

function _schedule() {
  clearTimeout(_timer);
  if (document.visibilityState !== 'visible') return;
  _timer = setTimeout(async () => { await refreshAirAlert(); _schedule(); }, POLL_MS);
}

/** Емуляція тривоги (меню розробника). undefined — повернути справжні дані. */
export function setAirAlertOverride(level) {
  _override = level;
  if (level === undefined) { state.airAlert = null; _loadLast(); }
  return refreshAirAlert();
}

let _started = false;
/** Запускає опитування (один раз). */
export function initAirAlert() {
  if (_started) return;
  _started = true;
  _loadLast();
  _loadHistory();
  _lastShown = _viewKey();
  if (_lastShown !== 'null|') bus.emit('air-alert:changed', { level: currentAlertLevel() });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      // Повернулися в застосунок: якщо дані застаріли, одразу прибрати сірий стан
      _notifyIfChanged();
      refreshAirAlert().then(_schedule);
    } else {
      clearTimeout(_timer);
    }
  });
  window.addEventListener('online', () => refreshAirAlert());
  refreshAirAlert().then(_schedule);
}
