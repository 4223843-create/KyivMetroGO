// ══ ПОШУК ЗУПИНОК НАЗЕМНОГО ТРАНСПОРТУ ПО ВСЬОМУ МІСТУ ══
// «лондонська» → зупинка «вул. Лондонська», маршрути через неї й 3 найближчі
// станції метро з орієнтовною відстанню пішки (Linka, 2026-12-17).
// Дані — public/ground-stops.json (міський ГІС, маршрутки — OSM; скрипт build-ground-routes.py):
//   stops:  [назва, lon, lat, [[slug, вихід, метри], …]]
//   routes: [вид, номер, кінцева, [індекси зупинок по порядку]]

import { state } from '../core/state.js';
import { lineTextColor } from '../ui/components.js';
import { escapeHtml } from '../ui/html.js';
import { searchTokens, queryWordsForExits, normalizeSearchText } from '../data/exitSearch.js';
import { mergeTwinStops } from '../domain/groundTrip.js';
import { openExitFor } from '../domain/openExits.js';
import { liftOnlyExits, noLiftAccessText } from './liftExits.js';
import { isStationClosed, isVestibuleClosed, stationColor } from '../domain/vestibules.js';
import { isOtherBank, pointBank, riverDistance } from '../domain/banks.js';
import { appFileUrl } from '../core/appUrl.js';
import { getPref } from '../core/prefs.js';

const MAX_BLOCKS     = 3;    // скільки зупинок показувати розгорнуто
const MAX_ROWS       = 6;    // скільки зупинок показувати списком
const WALK_M_PER_MIN = 75;   // ~4,5 км/год, як у пошуку адрес

// Слово «зупинка» в запиті необов'язкове: «зупинка лондонська» = «лондонська»
const STOP_WORDS = new Set(['зупинка', 'зупинки', 'зуп']);

const KINDS = [
  ['tram',    '🚋'],
  ['trolley', '🚎'],
  ['bus',     '🚌'],
  ['minibus', '🚐'],
];

let _raw     = null;   // ground-stops.json як є
let _data    = null;   // { stops: [{ name, lon, lat, near, tokens, routes, hidden }], routes, intervals, hours, deps }
let _loading = null;
let _pending = false;  // файл саме вантажиться

// Маршрутки — з OSM, там багато неточностей: лише з налаштуванням «Показувати маршрутки
// (дані OSM)» (Linka, 2026-12-18). Зупинка, де ходять тільки маршрутки, без нього схована.
function _build() {
  const withMinibus = getPref('minibusesOsm');
  // Та сама зупинка в два боки («Житнiй ринок» / «Житній ринок») — одна
  const merged = mergeTwinStops(
    _raw.stops.map(([name, lon, lat, near]) => ({ name, lon, lat, near })),
    _raw.routes, name => normalizeSearchText(name));
  const routes = merged.routes.filter(r => withMinibus || r[0] !== 'minibus');
  const stops = merged.stops.map((st, idx) =>
    ({ ...st, idx, tokens: searchTokens(st.name), routes: {}, hidden: false }));
  const any = new Set();
  for (const r of merged.routes) for (const i of r[3]) any.add(i);
  for (const [kind, ref, , seq] of routes) {
    for (const i of seq) {
      const list = (stops[i].routes[kind] ??= []);
      if (!list.includes(ref)) list.push(ref);
    }
  }
  for (const st of stops) st.hidden = any.has(st.idx) && !Object.keys(st.routes).length;
  _data = { stops, routes, intervals: _raw.intervals || {}, hours: _raw.hours || {}, deps: _raw.deps || {} };
}

let _onLoaded = null;

function _load(onLoaded) {
  if (onLoaded) _onLoaded = onLoaded;
  if (_loading) return;
  _pending = true;
  _loading = fetch(appFileUrl('ground-stops.json'))
    .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then(json => {
      if (json?.schema !== 1 || !Array.isArray(json.stops)) return;
      _raw = json;
      _build();
    })
    .catch(() => { _loading = null; })   // наступний пошук спробує ще раз
    .then(() => { _pending = false; _onLoaded?.(!!_data); });
}

/** true — зупинки ще вантажаться, тож «нічого не знайдено» казати рано. */
export const stopsPending = () => _pending;

/** Перемикач «Показувати маршрутки» змінився — перебудувати дані (якщо вже завантажені). */
export function refreshGroundStops() {
  if (_raw) _build();
}

/** Дані зупинок і маршрутів (null, поки не завантажились). */
export function groundStopsData(onLoaded, onFail) {
  // onLoaded — лише про вдале завантаження: перемальовка після невдалого знову просила б файл
  if (!_data) _load(onLoaded && (ok => { if (ok) onLoaded(); else onFail?.(); }));
  return _data;
}

/** Дані, якщо вже завантажені; самі не вантажаться. */
export const loadedGroundStops = () => _data;

/** Дані, щойно завантажаться (null — не вдалося). */
export async function groundStopsReady() {
  if (!_data) { _load(); await _loading; }
  return _data;
}

const _byNum = (a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0) || a.localeCompare(b, 'uk');

/** «🚎 17, 19 · 🚌 25, 69» */
function _routesText(routes) {
  return KINDS.filter(([k]) => routes[k]?.length)
    .map(([k, icon]) => `${icon} ${[...routes[k]].sort(_byNum).join(', ')}`)
    .join(' · ');
}

function _distText(m) {
  const dist = m < 1000 ? `${m} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`;
  if (m > FAR_M) return `~${dist}`;   // далі 5 км — лише відстань, без хвилин пішки
  return `~${dist} · ${Math.max(1, Math.round(m / WALK_M_PER_MIN))} хв`;
}

function _stationRow([slug, num0, m0], other) {
  const s = state.stationsData?.[slug];
  if (!s) return '';
  // Вихід зараз не працює — найближчий відкритий тієї ж станції
  const ok = openExitFor(s, num0, m0, (item, id) => isVestibuleClosed(slug, { ...item, id }), liftOnlyExits(s));
  if (!ok) return '';
  const num = ok.num, m = Math.round(ok.m / 10) * 10;
  const color = lineTextColor(stationColor(s));   // сірий, якщо станція закрита через тривогу
  return `<div class="search-item search-addr-station" data-slug="${s.slug}" role="button" tabindex="0">
    <div class="search-item-line" style="background-color:${color}"></div>
    <div class="search-item-text"><span>${escapeHtml(s.name)}</span><span class="search-item-hint">${[`вихід ${escapeHtml(num)}`, _distText(m), noLiftAccessText(s)].filter(Boolean).join(' · ')}</span>${other ? OTHER_BANK : ''}</div>
  </div>`;
}

/** Далі — лише відстань без хвилин пішки (Linka 2026-12-24: найближче метро показуємо для будь-якої адреси). */
export const FAR_M = 5000;
export const FAR_TEXT = 'метро далі ніж за 5 км';
/** Підсвічена позначка біля станції, до якої треба перейти Дніпро (Linka 2026-12-26). */
export const OTHER_BANK = '<span class="search-other-bank">на іншому березі</span>';

/**
 * 3 найближчі відкриті станції до точки, коли пішохідних відстаней у даних немає:
 * по прямій (через міст) × 1,3, найближчий вихід кожної.
 * @param {[number, number]} point — [довгота, широта]
 * @returns {Array<[string, string, number]>}
 */
export function stationsNearPoint(point) {
  const best = new Map();
  for (const s of Object.values(state.stationsData || {})) {
    if (isStationClosed(s)) continue;
    for (const [id, item] of Object.entries(s.exits_catalog || {})) {
      if (!item || item.hidden || isVestibuleClosed(s.slug, { ...item, id })) continue;
      for (const e of item.exit_numbers || []) {
        if (e.coordinates?.length !== 2 || e.temporarily_closed) continue;
        const m = riverDistance(point, e.coordinates) * 1.3;
        if (!best.has(s.slug) || best.get(s.slug)[2] > m) best.set(s.slug, [s.slug, String(e.num), m]);
      }
    }
  }
  return [...best.values()].sort((a, b) => a[2] - b[2]).slice(0, 3)
    .map(([slug, num, m]) => [slug, num, Math.round(m / 10) * 10]);
}

/**
 * У даних станції лише до 3 км; закриті (temporarily_closed) пропускаємо. Для зупинок
 * без них — найближчі за stationsNearPoint().
 * stop.near не змінюємо: за ним «Маршрут» пише «біля …» і шукає пересадку з метро.
 * @returns {Array<[string, string, number]>}
 */
function _nearFor(stop) {
  const near = stop.near.filter(([slug]) => !isStationClosed(state.stationsData?.[slug]));
  if (near.length || !state.stationsData) return near;
  stop.far ??= stationsNearPoint([stop.lon, stop.lat]);
  return stop.far;
}

function _stopBlock(stop) {
  const near = _nearFor(stop);
  const bank = pointBank([stop.lon, stop.lat]);
  const nearest = near[0] && { slug: near[0][0], m: near[0][2] };
  const rows = near.map(n => _stationRow(n, isOtherBank(bank, n[0], nearest))).join('');
  const routes = _routesText(stop.routes);
  // «Маршрут» — метро + наземний транспорт до цієї зупинки (шторка «Маршрут»)
  const go = Object.keys(stop.routes).length
    ? `<button type="button" class="search-route search-stop-route" data-stop="${stop.idx}" aria-label="Маршрут до зупинки ${escapeHtml(stop.name)}">Маршрут</button>`
    : '';
  return `<div class="search-addr">
    <div class="search-addr-title search-stop-title"><span>${escapeHtml(stop.name)}</span>${go}</div>
    ${routes ? `<div class="search-addr-note">${escapeHtml(routes)}</div>` : ''}
    ${rows || `<div class="search-addr-note">${FAR_TEXT}</div>`}
  </div>`;
}

function _stopRow(stop) {
  return `<div class="search-addr-street" data-fill="${escapeHtml(stop.name)}" role="button" tabindex="0">
    <span>${escapeHtml(stop.name)}</span><span class="search-item-hint">${escapeHtml(_routesText(stop.routes))}</span>
  </div>`;
}

/**
 * Зупинки, що відповідають запиту (кожне слово — початок слова назви).
 * Однакові назви (зупинки в різних кінцях міста) лишаються окремими.
 */
export function matchStops(query) {
  if (!_data) return [];
  const words = queryWordsForExits(searchTokens(query).filter(w => !STOP_WORDS.has(w)).join(' '));
  if (!words.length) return [];
  return _data.stops.filter(st => !st.hidden && words.every(q => st.tokens.some(t => t.startsWith(q))));
}

/**
 * HTML розділу «Зупинки» для пошуку (або '' — нічого / дані ще вантажаться).
 * @param {string}      query
 * @param {() => void}  onLoaded — дані довантажились (перемалювати)
 */
export function stopResultsHtml(query, onLoaded) {
  if (!getPref('stopsInSearch') || query.trim().length < 3) return '';
  if (!_data) { _load(onLoaded); return ''; }
  const found = matchStops(query);
  if (!found.length) return '';
  // Одна назва в кількох місцях міста («Поліклініка») — розгортаємо всі:
  // підставити назву в поле вже нічого б не звузило
  const oneName = new Set(found.map(st => st.name.toLowerCase())).size === 1;
  const html = found.length <= MAX_BLOCKS || oneName
    ? found.slice(0, MAX_ROWS).map(st => _stopBlock(st)).join('')
    : found.slice(0, MAX_ROWS).map(_stopRow).join('');
  return `<div class="search-section-title">Зупинки</div>${html}`;
}
