// ══ СХОВИЩЕ ДАНИХ ДОДАТКУ (НАТИВНЕ) ══
// Відповідальність: збереження даних користувача через Capacitor Preferences.
// Дані зберігаються надійно у системних сховищах iOS (UserDefaults) та Android (SharedPreferences).
// Читання синхронне з in-memory кешу, запис — асинхронний у фоні.
// Помилка фонового запису повідомляється подією 'storage:write-failed';
// перед перезавантаженням сторінки чекайте Storage.flush().
// Зміни ключів з іншої вкладки (лише веб) — подія 'storage:changed' { key }.

import { Preferences } from '@capacitor/preferences';
import { Capacitor }   from '@capacitor/core';
import { bus }         from './eventBus.js';

export const STORAGE_KEYS = {
  THEME:          'metro_theme',
  FAVS:           'metro_favs',
  EXIT_FAVS:      'metro_exit_favs',
  EXIT_LABELS:    'metro_exit_labels',
  LOCAL_EDITS:    'metro_local_edits',
  FAV_ROWS_ORDER: 'metro_fav_rows_order',
  CHECKINS:       'metro_checkins',
  CHECKIN_MODE:       'metro_checkin_mode',
  CHECKIN_BY_STATION: 'metro_checkin_by_station',
  CHECKIN_BY_EXIT:    'metro_checkin_by_exit',
  START_ON_FAV:   'metro_start_on_fav',
  LOCAL_ONLY_FEEDBACK: 'metro_local_only_feedback',
  HINTS_DONE:          'metro_hints_done',
  HIDE_INFO_BLOCKS:    'metro_hide_info_blocks',
  TOUR_DONE:           'metro_tour_done',
  FAV_ONLY_STREAK:     'metro_fav_only_streak',
  EDIT_MODE:           'metro_edit_mode',
  HIGHLIGHT_LIFTS:     'metro_highlight_lifts', // старе «Підсвічувати виходи з ліфтами», лише для переходу на ACCESSIBILITY
  SHOW_MAP_ACCESSIBILITY:  'metro_show_map_accessibility', // старий тумблер, лише для переходу на MAP_ACCESSIBILITY
  MAP_ACCESSIBILITY:       'metro_map_accessibility', // старий знак на мапі, лише для переходу на ACCESSIBILITY
  ACCESSIBILITY:           'metro_accessibility',
  SHOW_INTERVALS:          'metro_show_intervals',
  SHOW_STATION_HOURS:      'metro_show_station_hours',
  REDUCE_MOTION:           'metro_reduce_motion',
  PAGE_ZOOM:               'metro_page_zoom',
  TRANSPARENT_CONTROLS:    'metro_transparent_controls', // напівпрозорі кнопки внизу й меню «⋮»
  MENU_LABELS:             'metro_menu_labels',          // підписи біля іконок у меню «⋮»
  DIRECTION_SWITCH:        'metro_direction_switch',     // експеримент: перемикач напрямку в картці станції
  SHOW_GROUND_TRANSPORT:   'metro_show_ground_transport',
  STOPS_IN_SEARCH:         'metro_stops_in_search',  // зупинки громадського транспорту в пошуку й «Маршруті»
  MINIBUSES_OSM:           'metro_minibuses_osm',    // маршрутки (дані OSM) у зупинках і «Маршруті»
  LOCATE_IN_SEARCH:        'metro_locate_in_search',
  ROUTE_MAPS_APP:          'metro_route_maps_app',
  ROUTE_FROM:              'metro_route_from',      // «Звідки» в калькуляторі часу — остання вибрана станція
  RECENT_STATIONS:         'metro_recent_stations', // «Недавні» в порожньому пошуку: останні відкриті станції
  RECENT_ROUTE:            'metro_recent_route',    // «Недавні»: останній маршрут { from, to }
  DEV_STOPWATCH:     'metro_dev_stopwatch',      // секундомір розробника, що йде зараз
  DEV_STOPWATCH_LOG: 'metro_dev_stopwatch_log',  // збережені заміри секундоміра
  DEV_MODE:     'metro_dev_mode',
  DEV_LOG:      'metro_dev_log',
  DEV_VERIFIED: 'metro_dev_verified',
  DEV_NOTES:    'metro_dev_notes',
  DEV_BACKLOG:  'metro_dev_backlog',
  DEV_SYNC_LOCAL_TS: 'metro_dev_sync_local_ts',
  DEV_MENU_SECTIONS: 'metro_dev_menu_sections',
  DEV_CONFIRMATIONS: 'metro_dev_confirmations',
  DEV_STATION_NOTES: 'metro_dev_station_notes',
  DEV_EXITS_VERIFIED:    'metro_dev_exits_verified',
  DEV_DELETED_PHOTOS:    'metro_dev_deleted_photos',
  DEV_BACKLOG_SYNC_BASE: 'metro_dev_backlog_sync_base',
  DEV_BACKLOG_T:         'metro_dev_backlog_t',
  LOGO_STATE:     'metro_logo_state',
  LOGO_EGG_CYCLE: 'metro_logo_egg_cycle',
  CHECKIN_HATCH:  'metro_checkin_hatch',
  VESTIBULE_REPORTS:   'metro_vestibule_reports',   // листи розробнику «вестибюль працює», що чекають відправки
  FEEDBACK_OUTBOX:     'metro_feedback_outbox',     // правки станцій, що не пішли через відсутність мережі
  VESTIBULES_REOPENED: 'metro_vestibules_reopened', // ["slug|exitId"] — закриті вестибюлі, які людина відкрила («повідомити про відновлення роботи»)
  BETA_SIGNUPS:   'metro_beta_signups',   // [{ email, t }] — заявки на ранній доступ
  // Емуляція станів у режимі розробника (features/devEmulation.js)
  DEV_EMU_SNAPSHOT: 'metro_dev_emu_snapshot',
  DEV_EMU_PROFILE:  'metro_dev_emu_profile',
  DEV_EMU_CLOCK:    'metro_dev_emu_clock',
  DEV_EMU_STATIONS_OPEN: 'metro_dev_emu_stations_open', // '1' — працюють всі станції (без закритих станцій і розривів руху)
  DEV_EMU_EXITS_OPEN:    'metro_dev_emu_exits_open',    // '1' — працюють всі виходи (без закритих вестибюлів)
};

const memoryCache = new Map();

// Незавершені фонові записи — для Storage.flush()
const _pending = new Set();

function _track(key, write) {
  const op = write()
    .catch(err => {
      console.error('[Storage] запис не вдався:', key, err);
      bus.emit('storage:write-failed', { key });
    })
    .finally(() => _pending.delete(op));
  _pending.add(op);
}

// Ранній скрипт теми в index.html виконується до Storage.init() і може читати
// лише localStorage. На Android/iOS Preferences живе в нативному сховищі,
// тому дублюємо туди тему, щоб не було спалаху системної теми при запуску.
const THEME_BOOT_KEY = 'metro_theme_boot';
function _mirrorTheme(key) {
  if (key !== STORAGE_KEYS.THEME) return;
  try {
    const value = memoryCache.get(key);
    if (value == null) localStorage.removeItem(THEME_BOOT_KEY);
    else localStorage.setItem(THEME_BOOT_KEY, value);
  } catch { /* localStorage недоступний — лишається спалах, не помилка */ }
}

export const Storage = {
  /**
   * Наповнює in-memory кеш усіма відомими ключами з нативного сховища.
   * Використовує Promise.all для паралельного та швидкого завантаження.
   * @returns {Promise<void>}
   */
  async init() {
    const keys = Object.values(STORAGE_KEYS);
    
    // Паралельно запитуємо всі ключі з нативного сховища
    const promises = keys.map(key => Preferences.get({ key }));
    const results = await Promise.all(promises);

    results.forEach((res, index) => {
      if (res.value !== null) {
        memoryCache.set(keys[index], res.value);
      }
    });
    _mirrorTheme(STORAGE_KEYS.THEME);
  },

  /**
   * Синхронне читання з кешу оперативної пам'яті.
   * @param {string} key
   * @returns {string|null}
   */
  get(key) {
    return memoryCache.get(key) ?? null;
  },

  /**
   * Записує значення в оперативну пам'ять миттєво,
   * а в нативне сховище — асинхронно у фоні.
   * @param {string} key
   * @param {string} value
   */
  set(key, value) {
    const valStr = String(value);
    memoryCache.set(key, valStr);
    _mirrorTheme(key);

    // Фоновий нативний запис, який не блокує головний потік UI
    _track(key, () => Preferences.set({ key, value: valStr }));
  },

  /**
   * Видаляє ключ з кешу та нативного сховища.
   * @param {string} key
   */
  remove(key) {
    memoryCache.delete(key);
    _mirrorTheme(key);

    _track(key, () => Preferences.remove({ key }));
  },

  /**
   * Чекає завершення всіх фонових записів (наприклад, перед location.reload()).
   * @returns {Promise<void>}
   */
  async flush() {
    while (_pending.size) await Promise.allSettled([..._pending]);
  },

  /**
   * Відновлює дані з бекап-об'єкта.
   * На відміну від set(), виконує гарантований await — безпечно перед reload().
   * Спершу записує нові значення, а вже потім прибирає ключі, яких у копії немає:
   * якщо застосунок закриють посередині, дані не зникнуть (огляд коду №15).
   *
   * @param {Record<string, string>} data — розібраний і валідований бекап
   * @returns {Promise<void>}
   */
  async restoreFromBackup(data) {
    const APP_PREFIX = 'metro_';

    // 1. Записати нові значення — тільки metro_* рядки, без службових роздільників
    const restored = new Set();
    const setOps = [];
    for (const [key, value] of Object.entries(data)) {
      if (!key.startsWith(APP_PREFIX)) continue;
      if (key.startsWith('═'))         continue;  // роздільники dev-логу
      if (typeof value !== 'string')   continue;  // _dev_change_log — масив
      memoryCache.set(key, value);
      restored.add(key);
      setOps.push(Preferences.set({ key, value }));
    }
    await Promise.all(setOps);

    // 2. Прибрати відомі ключі, яких у копії немає
    const clearOps = Object.values(STORAGE_KEYS)
      .filter(key => !restored.has(key))
      .map(key => {
        memoryCache.delete(key);
        return Preferences.remove({ key });
      });
    await Promise.all(clearOps);
    _mirrorTheme(STORAGE_KEYS.THEME);
  },
};

// ══ ЧИТАННЯ JSON ЗІ ЗБЕРЕЖЕНИМ ТИПОМ ══
// Зі старої чи чужої резервної копії в ключі може опинитися не той тип
// (обʼєкт замість масиву). Такі значення вважаємо порожніми, а не валимо запуск.

/**
 * @param {string} key
 * @returns {any[]} масив або [], якщо значення немає, воно зіпсоване чи не масив
 */
export function readJsonArray(key) {
  try {
    const v = JSON.parse(Storage.get(key) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * @param {string} key
 * @returns {Record<string, any>} звичайний обʼєкт або {}
 */
export function readJsonObject(key) {
  try {
    const v = JSON.parse(Storage.get(key) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

// ══ СИНХРОНІЗАЦІЯ КЕШУ МІЖ ВКЛАДКАМИ (ДЛЯ ВЕБ-ВЕРСІЇ) ══
// На нативному Android Storage event між вкладками ніколи не тригериться
// (WebView — єдиний процес, вкладок немає). Реєструємо тільки на вебі.
// Модулі з власним кешем (вибране, чекіни, правки) слухають 'storage:changed'.

if (!Capacitor.isNativePlatform()) {
  const _VALID_KEYS = new Set(Object.values(STORAGE_KEYS));

  // Preferences на вебі зберігає ключі в localStorage з префіксом «CapacitorStorage.»
  const _PREFS_PREFIX = 'CapacitorStorage.';

  window.addEventListener('storage', (e) => {
    if (!e.key?.startsWith(_PREFS_PREFIX)) return;
    const key = e.key.slice(_PREFS_PREFIX.length);
    if (_VALID_KEYS.has(key)) {
      if (e.newValue === null) {
        memoryCache.delete(key);
      } else {
        memoryCache.set(key, e.newValue);
      }
      bus.emit('storage:changed', { key });
    }
  });
}