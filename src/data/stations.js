// src/data/stations.js
import { Capacitor }                      from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

import { state, startupSlug, hasStation } from '../core/state.js';
import { bus }                from '../core/eventBus.js';
import { traversePositions } from './positions.js';
import { validateStationsData, isValidStationsData, stationsVersion, newerSchemaAvailable, SUPPORTED_SCHEMA } from './validateStations.js';
import { buildExitSearchIndex } from './exitSearch.js';
import { appFileUrl }          from '../core/appUrl.js';
import { Storage, STORAGE_KEYS } from '../core/storage.js';

// ══ НАТИВНЕ ОНОВЛЕННЯ ДАНИХ СТАНЦІЙ ══════════════════════════
// SW обробляє stations.json для веб/PWA (спершу локальна копія, мережа у фоні + postMessage).
// На нативній платформі SW не реєструється (infra/serviceWorker.js) — та сама логіка тут:
//   1. одразу — новіша з копій: Filesystem.Cache або bundled в APK (localhost/stations.json)
//   2. у фоні — fetch з REMOTE_BASES; нова версія → Filesystem.Cache + тост

// Копія з сайту на GitHub Pages, а не прямо з main: сайт оновлюється лише після
// зеленої перевірки Check (.github/workflows/deploy.yml), тож зламаний коміт до
// встановлених застосунків не доходить.
// Файл своєї схеми (stations.v1.json): після несумісної зміни формату старі APK
// і далі отримують дані, які вміють читати. stations.json — запасний варіант,
// поки сайт ще не має файла зі схемою.
// Vercel — запасна адреса: адреси вшиті у встановлені APK, тож якщо GitHub Pages
// стане недоступним (перейменування, переїзд), дані й далі приходитимуть.
// Vercel теж оновлюється лише після зеленого Check (deploy.yml → Deploy Hook),
// а файл однаково перевіряється isValidStationsData перед записом у кеш.
const REMOTE_BASES = [
  'https://4223843-create.github.io/KyivMetroGO/',
  'https://kyiv-metro-go.vercel.app/',
];
const remoteStationsUrls = base => [`${base}stations.v${SUPPORTED_SCHEMA}.json`, `${base}stations.json`];
const NATIVE_CACHE_PATH   = 'stations_cache.json';
const FETCH_TIMEOUT_MS    = 3000;   // на кожен запит
const BACKGROUND_FETCH_TIMEOUT_MS = 15000;   // на кожен запит

// ══ ПРИВАТНІ СЛОВНИКИ (closure) ══════════════════════════════
// Заповнюються у hydrateStations(), читаються через slugByName() / getSlugByLower().
// Жоден зовнішній модуль не має прямого доступу до цих об'єктів.

/** @type {Record<string, string>}  назва_lowercase → slug */
const _nameToSlug  = {};

/** @type {Record<string, string>}  slug_lowercase → slug (оригінальний кейс) */
const _slugByLower = {};

// ══ АЛІАСИ ДЛЯ ПОШУКУ ═══════════════════════════════════════
// Застарілі або розмовні назви → нормалізований варіант.

const STATION_ALIASES = {
  'театральну':                'театральна',
  'площу українських героїв': 'площа українських героїв',
};

// ══ ДОПОМІЖНІ ФУНКЦІЇ ════════════════════════════════════════

const getStationsUrl = () => appFileUrl('stations.json');

// ══ ПУБЛІЧНІ ХЕЛПЕРИ ══════════════════════════════════════════

/**
 * Повертає slug станції за довільним рядком назви.
 * Нормалізує регістр, прибирає службові слова («пересадка на», «перехід до» тощо),
 * застосовує аліаси та stem-пошук для коротких збігів.
 *
 * @param {string} raw — сирий рядок (може містити «пересадка на Золоті Ворота»)
 * @returns {string|null} slug або null якщо не знайдено
 */
export function slugByName(raw) {
  if (!raw) return null;

  let normalized = raw
    .toLowerCase()
    .replace(/[\u00a0\u202f\u2009]/g, ' ')           // NBSP та вузькі пробіли → звичайний пробіл
    .replace(/(?:короткий |довгий )?пере(?:садка|хід) на\s*/g, '')
    .replace(/попередня\s*/g, '')
    .replace(/["'`ʼ’„"«».,]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // 1. Прямий збіг
  if (_nameToSlug[normalized]) return _nameToSlug[normalized];

  // 2. Аліаси
  for (const [alias, realName] of Object.entries(STATION_ALIASES)) {
    if (normalized.includes(alias)) {
      normalized = normalized.replace(alias, realName);
      break;
    }
  }
  if (_nameToSlug[normalized]) return _nameToSlug[normalized];

  // 3. Stem-пошук (скорочення кінця слова для відмінків)
  for (const [name, slug] of Object.entries(_nameToSlug)) {
    const stem = name.length > 6 ? name.slice(0, -2) : name;
    if (normalized.includes(stem)) return slug;
  }

  return null;
}

/**
 * Повертає оригінальний (правильного кейсу) slug за lowercase-версією.
 * Використовується у mapInteraction.js для зіставлення id SVG-зон з slug.
 *
 * @param {string} lowerSlug — slug.toLowerCase()
 * @returns {string|null}
 */
export function getSlugByLower(lowerSlug) {
  return _slugByLower[lowerSlug] ?? null;
}

// ══ ГІДРАТАЦІЯ ════════════════════════════════════════════════

/**
 * Емуляції меню розробника:
 *  «Працюють всі станції» — без закритих станцій, розривів руху й приміток про них;
 *  «Працюють всі виходи на всіх станціях» — без закритих вестибюлів.
 * Тривога лишається окремою емуляцією; приховані вестибюлі (hidden) лишаються прихованими.
 */
function _applyOpenEmulation(data) {
  const stations = Storage.get(STORAGE_KEYS.DEV_EMU_STATIONS_OPEN) === '1';
  const exits    = Storage.get(STORAGE_KEYS.DEV_EMU_EXITS_OPEN) === '1';
  if (!stations && !exits) return;
  if (stations) data.service_breaks = [];
  (data.stations || []).forEach(s => {
    if (stations) { delete s.temporarily_closed; delete s.service_note; }
    if (exits) {
      Object.values(s.exits_catalog || {}).forEach(v => { delete v.vestibule_closed; });
      (s.directions || []).forEach(d => (d.exits || []).forEach(ex => { delete ex.vestibule_closed; }));
    }
  });
}

/**
 * Заповнює state.stationsData та приватні словники зі свіжих даних.
 * Викликається з reloadStationsData після кожного fetch.
 *
 * Після наповнення stationsData синхронно емітує 'data:stations-hydrated'.
 * data/localEdits.js підписаний на цю подію: зберігає ці дані як незмінну базу і
 * кладе в stationsData копії з правками (EventBus синхронний, тож це відбувається
 * до повернення emit).
 *
 * @param {{ stations: Array, line_intervals?: object, service_breaks?: Array, alert_closures?: Array }} data — розібраний stations.json
 * @returns {Record<string, JsonObject>} state.stationsData
 */
export function hydrateStations(data) {
  _applyOpenEmulation(data);
  if (!state.stationsData) state.stationsData = {};
  Object.keys(state.stationsData).forEach(key => delete state.stationsData[key]);
  // Інтервали руху по лініях за годинами (будні / вихідні) — див. renderStationClock
  state.lineIntervals = data.line_intervals || {};
  // Розриви руху між сусідніми станціями (тріщина на карті, див. map/serviceBreaks.js)
  state.serviceBreaks = Array.isArray(data.service_breaks) ? data.service_breaks : [];
  // Станції, що не працюють під час повітряної тривоги (див. domain/airAlert.js)
  state.alertClosures = Array.isArray(data.alert_closures) ? data.alert_closures : [];

  Object.keys(_nameToSlug).forEach(k  => delete _nameToSlug[k]);
  Object.keys(_slugByLower).forEach(k => delete _slugByLower[k]);

  data.stations.forEach(station => {
    // ── РАЗВЕРТАННЯ КАТАЛОГУ ВИХОДІВ (Розпаковка DRY-посилань) ──
    // exits_catalog — словник на рівні станції; exits у directions посилаються
    // на записи каталогу через поле "id". Тут розгортаємо посилання у повні
    // об'єкти до того, як щось інше торкнеться даних.
    // ── РАЗВЕРТАННЯ КАТАЛОГУ ВИХОДІВ (Розпаковка DRY-посилань) ──
    const exitsCatalog = station.exits_catalog || {};

    (station.directions || []).forEach(dir => {
      (dir.exits || []).forEach(ex => {
        if (ex.id && exitsCatalog[ex.id]) {
          const catalogItem = exitsCatalog[ex.id];
          if (!ex.label && catalogItem.label) {
            ex.label = catalogItem.label;
          }
          // Станція, на яку веде підпис: пересадка чи інша станція (кнопка-посилання)
          ex.transfer_to ??= catalogItem.transfer_to;
          ex.link_to     ??= catalogItem.link_to;
          // Вестибюль закрито (напр. пошкоджено обстрілом) — картка показує заглушку
          ex.vestibule_closed ??= catalogItem.vestibule_closed;
          if (!ex.numbered_exits) {
            ex.numbered_exits = catalogItem.numbered_exits || catalogItem.exit_numbers;
          }
          if (!ex.exit_numbers) {
            ex.exit_numbers = catalogItem.exit_numbers || catalogItem.numbered_exits;
          }
        }
      });
    });
    
    // ── Плаский масив позицій (для feedback та пошуку) ──
    station.positions = [];
    traversePositions(station, ({ dir, exit, position }) => {
      // _key — постійний id позиції для локальних правок і підписів (див. data/localEdits.js)
      position._key = position.id;
      station.positions.push({
        dir:   dir.from,
        exit:  exit.label || '',
        wagon: position.wagon,
        doors: position.doors,
        _key:  position._key,
      });
    });

    // ... решта функції без змін ...

    // ── Заповнюємо приватні словники ──
    const cleanName = station.name.toLowerCase().replace(/["'`ʼ’„"«».,]/g, '');
    _nameToSlug[cleanName]                   = station.slug;
    _slugByLower[station.slug.toLowerCase()] = station.slug;

    // ── Пошуковий індекс ──
    const stationWords   = cleanName.split(/[\s\u00a0\u202f-]+/);
    const slugParts      = station.slug.split('.');
    const cleanEnName    = (slugParts.length > 1 ? slugParts[1] : station.slug)
                             .replace(/_/g, ' ').toLowerCase();
    const stationEnWords = cleanEnName.split(/\s+/);
    const acronym        = stationWords.map(word => word.charAt(0)).join('');
    const aliases        = (station.searchAliases ?? []).map(a => a.toLowerCase());

    station._searchIndex = [
      ...stationWords,
      ...stationEnWords,
      acronym,
      ...aliases.flatMap(alias => alias.split(/[\s\u00a0\u202f-]+/)),
    ];

    // ── Індекс виходів: підписи й вулиці (для пошуку, див. data/exitSearch.js) ──
    station._exitSearch = buildExitSearchIndex(station);

    state.stationsData[station.slug] = station;
  });

  // data/localEdits.js підписаний через bus.on('data:stations-hydrated'): запам'ятовує
  // ці дані як незмінну базу й підміняє станції в stationsData копіями з правками.
  bus.emit('data:stations-hydrated', { stationsData: state.stationsData });

  return state.stationsData;
}

// ══ ЗОНИ КАРТИ ════════════════════════════════════════════════

/**
 * Прив'язує SVG-зони на карті до slug-ів станцій.
 */
export function renderMapZones() {
  if (state.isZonesReady) return;

  const inner = document.getElementById('mapInner');
  const svgEl = inner?.querySelector('svg');
  if (!svgEl || !state.stationsData) return;

  svgEl.querySelectorAll('[id]').forEach((/** @type {SVGElement} */ el) => {
    const rawId = el.id.replace(/\d+$/, '').toLowerCase();
    const slug  = _slugByLower[rawId];

    if (!slug) return;

    el.style.fill                    = 'transparent';
    el.style.stroke                  = 'transparent';
    el.style.pointerEvents           = 'all';
    el.style.cursor                  = 'pointer';
    el.style.setProperty('-webkit-tap-highlight-color', 'transparent');
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', `Станція ${state.stationsData[slug].name}`);
  });

  // Написи на схемі — контури з aria-label без ролі (недопустимо для читача
  // екрана). Назву станції вже озвучує кнопка-зона вище, тож написи ховаємо.
  // aria-label лишається: на нього спирається стиль у mapInit.js.
  svgEl.querySelectorAll('[aria-label]:not([role])').forEach(el => {
    el.setAttribute('role', 'img');
    el.setAttribute('aria-hidden', 'true');
  });

  state.isZonesReady = true;
  checkAppReady();
}

export function checkAppReady() {
  if (!state.isMapReady || !state.isZonesReady) return;

  requestAnimationFrame(() => {
    document.getElementById('mapViewport')?.classList.remove('is-loading');
    bus.emit('map:sync-checkins');
  });
}

// ══ НАТИВНЕ ЗАВАНТАЖЕННЯ (три рівні надійності) ═══════════════

/**
 * Зчитує закешовану версію stations.json з Filesystem.Cache.
 * Повертає { data, version } або null якщо кеш відсутній / пошкоджений.
 *
 * @returns {Promise<{ data: JsonObject, version: number|string|null }|null>}
 */
async function _readFilesystemCache() {
  try {
    const cached = await Filesystem.readFile({
      path:      NATIVE_CACHE_PATH,
      directory: Directory.Cache,
      encoding:  Encoding.UTF8,
    });
    const data = JSON.parse(/** @type {string} */ (cached.data));  // UTF8 → завжди рядок
    if (!isValidStationsData(data)) throw new Error('invalid');
    return { data, version: data.version ?? null };
  } catch {
    return null; // кеш відсутній, пошкоджений або несумісний з цією версією застосунку
  }
}

/** Видаляє кеш з мережі — наступне читання візьме копію, вшиту в APK. */
async function _deleteFilesystemCache() {
  try {
    await Filesystem.deleteFile({ path: NATIVE_CACHE_PATH, directory: Directory.Cache });
  } catch {
    // кешу немає
  }
}

/**
 * Зберігає свіжі дані stations.json у Filesystem.Cache.
 * Помилка запису не є критичною — додаток продовжить роботу з мережевими даними.
 *
 * @param {JsonObject} data — розібраний об'єкт stations.json
 */
async function _writeFilesystemCache(data) {
  try {
    await Filesystem.writeFile({
      path:      NATIVE_CACHE_PATH,
      data:      JSON.stringify(data),
      directory: Directory.Cache,
      encoding:  Encoding.UTF8,
    });
  } catch {
    // Не критично: наступний запуск спробує знову.
  }
}

/** Копія stations.json, вшита в APK (або null). */
async function _readBundledStations() {
  try {
    const response = await fetch(getStationsUrl());
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** Новіша з двох локальних копій: Filesystem.Cache (з мережі) або вшита в APK. */
async function _readLocalStations() {
  const cached  = await _readFilesystemCache();
  const bundled = await _readBundledStations();
  // Після оновлення APK вшиті дані можуть бути новішими за кеш з мережі.
  if (cached && (!bundled || stationsVersion(cached.data) >= stationsVersion(bundled))) {
    return cached.data;
  }
  return bundled;
}

/**
 * Завантажує stations.json з сайту (основна адреса, потім запасна); null — якщо ніде не вдалося.
 * timeoutMs — на кожен запит окремо: 404 на файлі зі схемою не з'їдає час загального stations.json,
 * а повільна основна адреса не забирає весь час у запасної. Експорт — для тесту.
 */
export async function _fetchRemoteStations(timeoutMs) {
  for (const base of REMOTE_BASES) {
    const data = await _fetchFromBase(base, timeoutMs);
    if (data) return data;
  }
  return null;
}

/** fetch з власним тайм-аутом на цей один запит (разом із читанням тіла). */
async function _fetchJsonWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timeoutId  = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) return { status: response.status, data: null };
    // Перевіряємо вміст, а не content-type: проксі чи дзеркало можуть віддати text/plain.
    return { status: response.status, data: await response.json() };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function _fetchFromBase(base, timeoutMs) {
  try {
    for (const url of remoteStationsUrls(base)) {
      const { status, data } = await _fetchJsonWithTimeout(url, timeoutMs);
      if (status === 404) continue;   // файла зі схемою ще немає — беремо загальний
      if (!data) return null;
      // Дані вже в новішому форматі — цей застосунок їх не прочитає; просимо оновитися
      if (newerSchemaAvailable(data)) bus.emit('stations:app-outdated');
      // Зіпсований або несумісний файл не потрапляє в кеш і не ламає запуск.
      return isValidStationsData(data) ? data : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Фонова перевірка оновлень: нова версія зберігається в Filesystem.Cache і
 * застосовується при наступному запуску або після тосту «Перезавантажити».
 */
async function _refreshStationsInBackground(currentVersion) {
  const fresh = await _fetchRemoteStations(BACKGROUND_FETCH_TIMEOUT_MS);
  const base  = Math.max(Number(currentVersion ?? 0), _newestKnownVersion);
  if (!fresh || stationsVersion(fresh) <= base) return;
  await _writeFilesystemCache(fresh);
  _newestKnownVersion = stationsVersion(fresh);
  // Дзеркало SW-логіки: там postMessage({ type: 'STATIONS_UPDATED' }),
  // тут — bus.emit, який swUpdate.js перехоплює через підписку.
  bus.emit('stations:updated', { version: fresh.version });
}

/**
 * Завантажує stations.json для нативної платформи — спершу локально:
 * одразу повертає новішу з локальних копій (кеш або APK), а мережу перевіряє
 * у фоні, тож інтернет ніколи не гальмує запуск.
 * forceFresh — навпаки, спершу мережа (з таймаутом), а локальна копія як запас.
 *
 * @param {boolean} forceFresh
 * @returns {Promise<JsonObject>} розібраний stations.json
 */
async function _fetchStationsNative(forceFresh = false) {
  if (forceFresh) {
    const fresh = await _fetchRemoteStations(FETCH_TIMEOUT_MS);
    if (fresh) {
      await _writeFilesystemCache(fresh);
      return fresh;
    }
  }

  const local = await _readLocalStations();
  if (!local) throw new Error('stations.json: немає ні кешу, ні вшитої копії');
  if (!forceFresh) _refreshStationsInBackground(stationsVersion(local));
  return local;
}

// Найновіша версія даних, про яку знаємо: завантажена або вже збережена у фоні.
// Повторна перевірка не показує тост вдруге про ту саму версію.
let _newestKnownVersion = 0;

/**
 * Перевірка оновлень даних при поверненні застосунку з фону. Встановлений
 * застосунок на телефоні роками може не перезапускатися «з нуля», тож перевірки
 * лише при старті замало. Нова версія — той самий тост «Перезавантажити».
 * Веб: запит іде через SW, який віддає копію й перевіряє мережу у фоні.
 */
export function checkStationsUpdate() {
  if (Capacitor.isNativePlatform()) {
    _refreshStationsInBackground(_newestKnownVersion);
  } else {
    fetch(getStationsUrl()).catch(() => {});
  }
}

// ══ ЗАВАНТАЖЕННЯ (публічне) ════════════════════════════════════

/**
 * Завантажує та гідратує stations.json.
 * На нативній платформі — _fetchStationsNative() (локальна копія, мережа у фоні).
 * На веб/PWA — прямий fetch; SW віддає збережену копію й оновлює її у фоні.
 *
 * @param {boolean} [forceFresh] примусово (типово false) оновити дані (ігнорувати кеш/SW)
 * @returns {Promise<Record<string, JsonObject>>} state.stationsData після гідратації
 */
export async function reloadStationsData(forceFresh = false) {
  // Емуляція з меню розробника (одноразово, до наступного перезапуску)
  const emuSlow = !forceFresh && _takeEmuFlag('slowData');
  const emuBad  = !forceFresh && _takeEmuFlag('badData');
  if (emuSlow) await new Promise(r => setTimeout(r, 8000));

  const data = Capacitor.isNativePlatform()
    ? await _fetchStationsNative(forceFresh)
    : await _fetchStationsWeb(forceFresh);
  _newestKnownVersion = Math.max(_newestKnownVersion, stationsVersion(data));

  let hydrated;
  try {
    if (emuBad) throw new Error('емуляція: пошкоджені дані');
    hydrated = _hydrateChecked(data);
  } catch (err) {
    // Локальна копія зіпсована чи несумісна — не лишаємо застосунок «цеглиною»
    // до наступного оновлення даних, а беремо запасну копію.
    console.error('[stations] дані непридатні, беремо запасну копію:', err);
    const fallback = await _loadFallbackStations();
    if (!fallback) throw err;
    hydrated = _hydrateChecked(fallback);
    state.stationsFallbackUsed = true;
  }

  if (!forceFresh) {
    renderMapZones();
    handleStartupStation(hydrated);
  }

  bus.emit('fav:render-on-load');

  return hydrated;
}

/** Прапорець емуляції в sessionStorage: читаємо й одразу знімаємо. */
function _takeEmuFlag(name) {
  try {
    const key = `metro_emu_${name}`;
    const on = sessionStorage.getItem(key) === '1';
    if (on) sessionStorage.removeItem(key);
    return on;
  } catch {
    return false;
  }
}

function _hydrateChecked(data) {
  const errors = validateStationsData(data);
  if (errors.length) throw new Error(`stations.json: ${errors.join('; ')}`);
  return hydrateStations(data);
}

/**
 * Запасна копія, якщо основна непридатна.
 * Нативно — видаляємо кеш з мережі й беремо вшиту в APK.
 * Веб — питаємо мережу повз збережену копію SW.
 */
async function _loadFallbackStations() {
  try {
    if (Capacitor.isNativePlatform()) {
      await _deleteFilesystemCache();
      return await _readBundledStations();
    }
    return await _fetchStationsWeb(true);
  } catch {
    return null;
  }
}

/** Веб/PWA: SW перехоплює цей fetch — віддає збережену копію, мережу перевіряє у фоні. */
async function _fetchStationsWeb(forceFresh) {
  const stationsUrl = getStationsUrl();
  const response    = await fetch(
    stationsUrl,
    forceFresh ? { cache: 'no-store' } : undefined,
  );

  if (!response.ok) {
    throw new Error(
      `stations.json request failed: ${response.status} ${response.statusText} (${stationsUrl.href})`,
    );
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('json')) {
    throw new Error(
      `stations.json returned non-JSON content: ${contentType || 'unknown'} (${stationsUrl.href})`,
    );
  }

  try {
    return await response.json();
  } catch (parseError) {
    throw new Error(
      `stations.json contains invalid JSON (${stationsUrl.href}): ${parseError.message}`,
      { cause: parseError },
    );
  }
}

// Станцію з посилання ?station= відкриваємо лише при першому завантаженні,
// а не при кожному перезавантаженні даних (наприклад, після скидання правок).
let _startupStationHandled = false;

function handleStartupStation(data) {
  if (_startupStationHandled) return;
  _startupStationHandled = true;
  if (startupSlug && hasStation(startupSlug)) {
    requestAnimationFrame(() => bus.emit('station:open', { slug: startupSlug }));
  }
}

/** Версія даних станцій, з якою працює застосунок (0 — ще не завантажено). Для звіту про збій. */
export function loadedStationsVersion() {
  return _newestKnownVersion;
}
