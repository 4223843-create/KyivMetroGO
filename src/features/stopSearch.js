// ══ ПОШУК ЗУПИНОК НАЗЕМНОГО ТРАНСПОРТУ ПО ВСЬОМУ МІСТУ ══
// «лондонська» → зупинка «вул. Лондонська», маршрути через неї й 3 найближчі
// станції метро з орієнтовною відстанню пішки (Linka, 2026-12-17).
// Дані — public/ground-stops.json (OSM, скрипт build-ground-stops.py):
//   stops:  [назва, lon, lat, [[slug, вихід, метри], …]]
//   routes: [вид, номер, кінцева, [індекси зупинок по порядку]]

import { state } from '../core/state.js';
import { LINE_COLOR } from '../core/constants.js';
import { lineTextColor } from '../ui/components.js';
import { escapeHtml } from '../ui/html.js';
import { searchTokens, queryWordsForExits } from '../data/exitSearch.js';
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

let _data    = null;   // { stops: [{ name, lon, lat, near, tokens, routes }], routes }
let _loading = null;

function _load(onLoaded) {
  if (_loading) return;
  _loading = fetch(appFileUrl('ground-stops.json'))
    .then(r => (r.ok ? r.json() : null))
    .then(json => {
      if (json?.schema !== 1 || !Array.isArray(json.stops)) return;
      const stops = json.stops.map(([name, lon, lat, near], idx) =>
        ({ idx, name, lon, lat, near, tokens: searchTokens(name), routes: {} }));
      for (const [kind, ref, , seq] of json.routes) {
        for (const i of seq) {
          const list = (stops[i].routes[kind] ??= []);
          if (!list.includes(ref)) list.push(ref);
        }
      }
      _data = { stops, routes: json.routes, intervals: json.intervals || {} };
      onLoaded?.();
    })
    .catch(() => { _loading = null; });   // наступний пошук спробує ще раз
}

/** Дані зупинок і маршрутів (null, поки не завантажились). */
export function groundStopsData(onLoaded) {
  if (!_data) _load(onLoaded);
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
  return `≈ ${dist} · ${Math.max(1, Math.round(m / WALK_M_PER_MIN))} хв`;
}

function _stationRow([slug, num, m], lineFilter) {
  const s = state.stationsData?.[slug];
  if (!s || (lineFilter.size && !lineFilter.has(s.line))) return '';
  const color = lineTextColor(LINE_COLOR[s.line]);
  return `<div class="search-item search-addr-station" data-slug="${s.slug}">
    <div class="search-item-line" style="background-color:${color}"></div>
    <div class="search-item-text"><span>${escapeHtml(s.name)}</span><span class="search-item-hint">вихід ${escapeHtml(num)} · ${_distText(m)}</span></div>
  </div>`;
}

function _stopBlock(stop, lineFilter) {
  const rows = stop.near.map(n => _stationRow(n, lineFilter)).join('');
  const routes = _routesText(stop.routes);
  // «Маршрут» — метро + наземний транспорт до цієї зупинки (шторка «Маршрут»)
  const go = Object.keys(stop.routes).length
    ? `<button type="button" class="search-route search-stop-route" data-stop="${stop.idx}" aria-label="Маршрут до зупинки ${escapeHtml(stop.name)}">Маршрут</button>`
    : '';
  return `<div class="search-addr">
    <div class="search-addr-title search-stop-title"><span>${escapeHtml(stop.name)}</span>${go}</div>
    ${routes ? `<div class="search-addr-note">${escapeHtml(routes)}</div>` : ''}
    ${rows || '<div class="search-addr-note">метро далі ніж за 3 км</div>'}
  </div>`;
}

function _stopRow(stop) {
  return `<div class="search-addr-street" data-fill="${escapeHtml(stop.name)}">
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
  return _data.stops.filter(st => words.every(q => st.tokens.some(t => t.startsWith(q))));
}

/**
 * HTML розділу «Зупинки» для пошуку (або '' — нічого / дані ще вантажаться).
 * @param {string}      query
 * @param {Set<string>} lineFilter
 * @param {() => void}  onLoaded — дані довантажились (перемалювати)
 */
export function stopResultsHtml(query, lineFilter, onLoaded) {
  if (!getPref('stopsInSearch') || query.trim().length < 3) return '';
  if (!_data) { _load(onLoaded); return ''; }
  const found = matchStops(query);
  if (!found.length) return '';
  // Одна назва в кількох місцях міста («Поліклініка») — розгортаємо всі:
  // підставити назву в поле вже нічого б не звузило
  const oneName = new Set(found.map(st => st.name.toLowerCase())).size === 1;
  const html = found.length <= MAX_BLOCKS || oneName
    ? found.slice(0, MAX_ROWS).map(st => _stopBlock(st, lineFilter)).join('')
    : found.slice(0, MAX_ROWS).map(_stopRow).join('');
  return `<div class="search-section-title">Зупинки</div>${html}`;
}
