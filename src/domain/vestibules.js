// ══ ЗАКРИТІ ВЕСТИБЮЛІ ══
// Відповідальність: вестибюлі з "vestibule_closed": true у exits_catalog (stations.json)
// картка показує як «Цей вестибюль не працює». Якщо людина натисне «повідомити про
// відновлення роботи», вестибюль відкривається лише в неї (Storage), а розробнику
// через хвилину йде лист. Поки лист не пішов, «скасувати» прибирає і його.
// Невідправлені листи лежать у Storage: переживають перезапуск і відправляються,
// щойно з'явиться мережа.
// Так само працює тимчасово недоступна станція ("temporarily_closed": true на рівні
// станції): сіра на карті й у картці, «Станція запрацювала? Повідомте розробника».

import { Storage, STORAGE_KEYS } from '../core/storage.js';
import { bus } from '../core/eventBus.js';
import { LINE_COLOR, CLOSED_STATION_COLOR } from '../core/constants.js';
import { isStationAlertClosed } from './airAlert.js';

// Листи розробнику надсилає services/vestibuleReports.js: тут лише черга в Storage
// і подія 'vestibule:reports-changed' (огляд коду №27 — domain не ходить у мережу).

const _key = (slug, exitId) => `${slug}|${exitId}`;

function _readList(storageKey) {
  try {
    const list = JSON.parse(Storage.get(storageKey) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const _readReopened = () => _readList(STORAGE_KEYS.VESTIBULES_REOPENED);
export const readVestibuleReports = () => _readList(STORAGE_KEYS.VESTIBULE_REPORTS);
const _readReports  = readVestibuleReports;
const _saveReopened = list => Storage.set(STORAGE_KEYS.VESTIBULES_REOPENED, JSON.stringify(list));
export const saveVestibuleReports = list => Storage.set(STORAGE_KEYS.VESTIBULE_REPORTS, JSON.stringify(list));
const _saveReports  = saveVestibuleReports;

/** Чи показувати на картці заглушку замість виходу. */
export function isVestibuleClosed(slug, exit) {
  return !!exit?.vestibule_closed && !_readReopened().includes(_key(slug, exit.id));
}

/** Закритий за даними вестибюль, який людина відкрила в себе (тоді є «скасувати»). */
export function isVestibuleReopened(slug, exit) {
  return !!exit?.vestibule_closed && _readReopened().includes(_key(slug, exit.id));
}

// Ключ станції цілком (у тому ж списку, що й вестибюлі): «slug|*»
export const STATION_KEY = '*';

/** Станція тимчасово не працює (за даними) і людина не відкрила її в себе. */
export function isStationClosed(s) {
  return !!s?.temporarily_closed && !_readReopened().includes(_key(s.slug, STATION_KEY));
}

/** Станція зараз не приймає пасажирів: закрита за даними або під час тривоги. */
export const isStationOutOfService = s => isStationClosed(s) || isStationAlertClosed(s);

/** Колір станції: гілки, а для тимчасово недоступної (і закритої на час тривоги) — сірий. */
export function stationColor(s) {
  if (isStationOutOfService(s)) return CLOSED_STATION_COLOR;
  return LINE_COLOR[s?.line] || 'var(--text-muted)';
}

/** Недоступна за даними станція, яку людина відкрила в себе (тоді є «скасувати»). */
export function isStationReopened(s) {
  return !!s?.temporarily_closed && _readReopened().includes(_key(s.slug, STATION_KEY));
}

/** Відкриває станцію лише на цьому пристрої і ставить лист розробнику в чергу. */
export function reopenStation(s) {
  reopenVestibule(s.slug, STATION_KEY, { station: s.name });
}

/** Скасовує відкриття станції. @returns {boolean} true — лист ще не пішов */
export function cancelStationReopen(s) {
  return cancelVestibuleReopen(s.slug, STATION_KEY);
}

/**
 * Відкриває вестибюль лише на цьому пристрої і ставить лист розробнику в чергу
 * (піде через REPORT_DELAY_MS, якщо людина не скасує).
 */
export function reopenVestibule(slug, exitId, { station = '', label = '' } = {}) {
  const key = _key(slug, exitId);
  const reopened = _readReopened();
  if (!reopened.includes(key)) _saveReopened([...reopened, key]);

  const reports = _readReports().filter(r => r.key !== key);
  reports.push({ key, station, exitId, label, at: Date.now() });
  _saveReports(reports);
  bus.emit('vestibule:reports-changed');
}

/**
 * Скасовує відкриття: вестибюль знову закритий, невідправлений лист прибрано.
 * @returns {boolean} true — лист ще не пішов і його скасовано
 */
export function cancelVestibuleReopen(slug, exitId) {
  const key = _key(slug, exitId);
  _saveReopened(_readReopened().filter(k => k !== key));
  const reports = _readReports();
  const left = reports.filter(r => r.key !== key);
  if (left.length !== reports.length) _saveReports(left);
  bus.emit('vestibule:reports-changed');
  return left.length !== reports.length;
}

/**
 * Прибирає «відкриті в себе» вестибюлі й станції, які за даними вже не закриті.
 * Інакше, коли вестибюль колись закриють знову, старий запис приховав би нове закриття.
 * @param {Record<string, any>} stationsData — slug → станція
 */
export function pruneReopened(stationsData) {
  const slugs = Object.keys(stationsData || {});
  if (!slugs.length) return;
  const reopened = _readReopened();
  const stillClosed = key => {
    const sep = key.lastIndexOf('|');
    const slug = key.slice(0, sep), id = key.slice(sep + 1);
    const s = Object.prototype.hasOwnProperty.call(stationsData, slug) ? stationsData[slug] : null;
    if (!s) return false;
    if (id === STATION_KEY) return !!s.temporarily_closed;
    const cat = s.exits_catalog || {};
    return Object.prototype.hasOwnProperty.call(cat, id) && !!cat[id]?.vestibule_closed;
  };
  const left = reopened.filter(stillClosed);
  if (left.length !== reopened.length) _saveReopened(left);
}


// ── Приховані вестибюлі ──────────────────────────────────────────────────────
// "hidden": true у exits_catalog — вестибюль є в даних (виходи, координати), але
// directions на нього не посилаються, тож картка, пошук і Вибране його не бачать.
// Єдиний шлях в інтерфейс — меню правок: «+ Додати вестибюль» додає його в напрям
// як новий вихід із номерами виходів цього вестибюля.

/**
 * Приховані вестибюлі станції.
 * @param {JsonObject} s — станція (з exits_catalog)
 * @returns {Array<[string, JsonObject]>} пари [id групи, запис каталогу]
 */
export function hiddenVestibules(s) {
  return Object.entries(s?.exits_catalog || {}).filter(([, v]) => v?.hidden);
}

/** «виходи 6, 7» / «вихід 3» для запису каталогу. */
export function vestibuleExitsText(item) {
  const nums = (item?.exit_numbers || []).map(e => e.num).filter(Boolean);
  if (!nums.length) return '';
  return `${nums.length > 1 ? 'виходи' : 'вихід'} ${nums.join(', ')}`;
}
