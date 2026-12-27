// ══ ПОВІТРЯНА ТРИВОГА І ЗАКРИТІ ПІД ЧАС НЕЇ СТАНЦІЇ ══
// Під час тривоги в Києві частина станцій не працює (наземна ділянка червоної
// лінії Дніпро – Лісова). Які саме — у stations.json → alert_closures:
//   [{ stations: [slug…], levels?: ["yellow","red"], note, detail?, banner…, bus_hours?, red?: { … } }]
// levels не вказано — станції закриті під час будь-якої тривоги. red — тексти, що на
// червоному рівні інші: за прямої загрози поліція може закрити мости, тож автобус 1М —
// «якщо мости відкриті» (Linka 2026-12-26). bus_hours — коли він їздить в обидва боки (з розкладу
// Київпастрансу, як hours у ground-stops.json): поза цими годинами про нього не пишемо.
// Стан тривоги — services/airAlert.js (API «Київ Цифровий»). Немає свіжих даних
// (немає мережі, API не відповідає) — нічого не закриваємо, щоб не вводити в оману.

import { state } from '../core/state.js';
import { kyivTimeZone } from '../core/kyivZone.js';
import { dayMinutes, isLineInService } from './serviceHours.js';

// Причини тривоги в API «Київ Цифровий»: дрони — жовтий рівень, решта — червоний
const YELLOW_CAUSES = new Set(['drone']);

/**
 * Рівень тривоги за станом і причинами з API.
 * @returns {null|'yellow'|'red'|'unknown'} null — тривоги немає;
 *   'unknown' — тривога без типу (для міста це червоний рівень)
 */
export function alertLevel(stateCode, causes = []) {
  if (stateCode !== 1) return null;
  if (!causes.length) return 'unknown';
  return causes.every(c => YELLOW_CAUSES.has(c)) ? 'yellow' : 'red';
}

// Один форматер на все (історія тривог — тисячі записів, новий Intl на кожен — повільно)
let _parts;
const _kyivParts = () => (_parts ??= new Intl.DateTimeFormat('en-GB', {
  timeZone: kyivTimeZone(), hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
}));

/**
 * Час початку тривоги з поля created_at API («2026-12-11 21:48:01» — київський час)
 * у мілісекундах, або null.
 */
export function kyivTimeToMs(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(str || '');
  if (!m) return null;
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  // Зсув Києва від UTC саме в ту мить (зимовий +2, літній +3)
  const parts = Object.fromEntries(_kyivParts().formatToParts(new Date(naive)).map(p => [p.type, p.value]));
  const asKyiv = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return naive - (asKyiv - naive);
}

/** «25 хв», «1 год», «2 год 5 хв»; менше хвилини — null. */
export function formatAlertDuration(ms) {
  const min = Math.floor(ms / 60000);
  if (!(min >= 1)) return null;
  const h = Math.floor(min / 60), m = min % 60;
  return [h ? `${h} год` : '', m ? `${m} хв` : ''].filter(Boolean).join(' ');
}

// ── Історія тривог (GET /air-alert/history «Київ Цифровий»: усі зміни стану з 2022 року) ──

/**
 * Тривоги з історії API: [[початок, відбій], …] у мс, від найстаріших.
 * Кілька записів «тривога» поспіль (змінилась причина) — одна тривога від першого;
 * незавершену (поточну) не беремо.
 * @param {{state:number, created_at:string}[]} items — як в API, від найновіших
 */
export function alertsFromHistory(items) {
  const out = [];
  let start = null;
  for (let i = (items?.length || 0) - 1; i >= 0; i--) {
    const it = items[i];
    const t = kyivTimeToMs(it?.created_at);
    if (t === null) continue;
    if (it.state === 1) { if (start === null) start = t; }
    else if (it.state === 0 && start !== null) { if (t > start) out.push([start, t]); start = null; }
  }
  return out;
}

const DAY_MS = 24 * 60 * 60 * 1000;
let _dayFmt;
/** Номер київської календарної доби (для «за сьогодні», «за 3 дні»). */
const _kyivDay = t => {
  const [y, mo, d] = (_dayFmt ??= new Intl.DateTimeFormat('en-CA', {
    timeZone: kyivTimeZone(), year: 'numeric', month: '2-digit', day: '2-digit',
  })).format(new Date(t)).split('-').map(Number);
  return Math.round(Date.UTC(y, mo - 1, d) / DAY_MS);
};

/**
 * Для розгорнутої плашки: середня тривалість тривог, що скінчились за останні 7 діб,
 * і за скільки календарних днів (сьогодні — 1) поточна тривога найдовша.
 * longestDays — 0, якщо за сьогодні вже була довша або порівнювати нема з чим.
 * @param {[number, number][]} alerts — alertsFromHistory
 * @param {number} startedAt — початок поточної тривоги
 */
export function alertHistoryStats(alerts, startedAt, now = Date.now()) {
  // Поточна тривога могла потрапити в історію з відбоєм, якщо дані свіжіші за стан
  const past = (alerts || []).filter(([s]) => s < startedAt - 60 * 1000);
  const week = past.filter(([, e]) => e > now - 7 * DAY_MS);
  const avgMs = week.length ? week.reduce((a, [s, e]) => a + e - s, 0) / week.length : null;
  let longestDays = 0;
  if (Number.isFinite(startedAt) && past.length) {
    const dur = now - startedAt;
    const today = _kyivDay(now);
    let longer = null;
    for (let i = past.length - 1; i >= 0; i--) if (past[i][1] - past[i][0] >= dur) { longer = past[i]; break; }
    // Довша не траплялась за всю історію — від першого запису
    const days = today - (longer ? _kyivDay(longer[1]) : _kyivDay(past[0][0]) - 1);
    // Хоч одна інша тривога за ці дні (усі вони коротші — довша була раніше)
    const beaten = _kyivDay(past[past.length - 1][1]) > today - days;
    if (days >= 1 && beaten) longestDays = days;
  }
  return { avgMs, longestDays };
}

const _plural = (n, one, few, many) => {
  const d = n % 10, h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
};

// Однозначні числа в тексті — словами («за три дні»), від 10 — цифрами (Linka 2026-12-27)
const _WORDS = [null, 'один', 'два', 'три', 'чотири', "п'ять", 'шість', 'сім', 'вісім', "дев'ять"];
const _count = (n, one, few, many) => `${_WORDS[n] || n} ${_plural(n, one, few, many)}`;

/**
 * «за сьогодні», «за три дні», «за тиждень», «за 16 днів», «за два тижні», «за два місяці», «за рік»…
 * До місяця — точно в днях (рівно 7, 14, 21, 28 — тижнями), далі — повні місяці, роки.
 */
export function longestPeriodText(days) {
  if (days <= 1) return 'за сьогодні';
  if (days < 30) {
    if (days === 7) return 'за тиждень';
    if (days % 7 === 0) return `за ${_count(days / 7, 'тиждень', 'тижні', 'тижнів')}`;
    return `за ${_count(days, 'день', 'дні', 'днів')}`;
  }
  if (days < 60) return 'за місяць';
  if (days < 365) return `за ${_count(Math.floor(days / 30), 'місяць', 'місяці', 'місяців')}`;
  const y = Math.floor(days / 365);
  return y === 1 ? 'за рік' : `за ${_count(y, 'рік', 'роки', 'років')}`;
}

/** Дані про тривогу старші за це — вважаємо, що не знаємо, чи вона є. */
export const ALERT_STALE_MS = 3 * 60 * 1000;

/** Поточний рівень тривоги або null (немає тривоги чи немає свіжих даних). */
export function currentAlertLevel(now = Date.now()) {
  const a = state.airAlert;
  if (!a || now - a.checkedAt > ALERT_STALE_MS) return null;
  return a.level;
}

/** Правило з текстами для цього рівня: тривога без типу для міста — червоний рівень. */
export const ruleAtLevel = (rule, level) => (rule?.red && level !== 'yellow' ? { ...rule, ...rule.red } : rule);

/** Червоний рівень (і тривога без типу): поліція може закрити мости через Дніпро. */
export const bridgesMayClose = (now = Date.now()) => {
  const level = currentAlertLevel(now);
  return !!level && level !== 'yellow';
};

/**
 * «Автобус 1М: …», поки він їздить, інакше ''. Годин у даних немає — вважаємо, що їздить.
 * @param {any} rule — з alert_closures (після ruleAtLevel)
 * @param {Date} now — київський час (appNow())
 */
function _alertBus(rule, now) {
  const hours = rule?.bus_hours?.[now.getDay() === 0 || now.getDay() === 6 ? 'weekend' : 'weekday'];
  const cur = dayMinutes(`${now.getHours()}:${now.getMinutes()}`);
  const runs = !hours || (cur >= dayMinutes(hours[0]) && cur <= dayMinutes(hours[1]));
  return (runs && rule?.banner_bus) || '';
}

/**
 * Рядки плашки «Повітряна тривога»: що з метро, подробиці й автобус (два останні — у розгорнутій).
 * Уночі, коли метро не ходить, — про укриття, без автобуса.
 * @param {any} rule — з alert_closures (після ruleAtLevel)
 * @param {boolean} inService — метро на цій лінії ще ходить
 * @param {Date} now — київський час (appNow())
 */
export const alertBannerTexts = (rule, inService, now) => (inService
  ? { line: rule?.banner || '', more: rule?.banner_more || '', bus: _alertBus(rule, now) }
  : { line: rule?.banner_night || '', more: [rule?.banner_night_more, rule?.banner_more].filter(Boolean).join('. '), bus: '' });

/** Подробиці на картці закритої станції: де ходять поїзди і, поки їздить, автобус. */
export function alertDetail(rule, now) {
  const detail = rule?.detail || '', bus = _alertBus(rule, now);
  // У збережених на телефоні старих даних автобус уже є в detail
  return detail.includes(bus) ? detail : `${detail}. ${bus}`;
}

/** Правило alert_closures, що зараз закриває станцію, або null. */
export function alertClosureFor(s, now = Date.now()) {
  if (!s) return null;
  const level = currentAlertLevel(now);
  if (!level) return null;
  const rule = (state.alertClosures || []).find(r =>
    r.stations?.includes(s.slug) &&
    (!r.levels?.length || r.levels.includes(level) || (level === 'unknown' && r.levels.includes('red')))
  );
  return rule ? ruleAtLevel(rule, level) : null;
}

export const isStationAlertClosed = (s, now) => !!alertClosureFor(s, now);

/**
 * Чи ходить зараз метро на лінії, якої стосується правило. Уночі не ходить, тож
 * «лише Академмістечко – Арсенальна» й автобус 1М не показуємо (знімок Linka 2026-12-26, 00:09).
 * @param {any} rule — з alert_closures
 * @param {Date} now — київський час (appNow())
 */
export function isAlertLineInService(rule, now) {
  const stations = state.stationsData || {};
  return isLineInService(Object.values(stations), stations[rule?.stations?.[0]]?.line, now);
}

/** Скільки після останньої відомої тривоги ще казати «немає свіжих даних». */
export const ALERT_UNKNOWN_MAX_MS = 12 * 60 * 60 * 1000;

/**
 * Остання перевірка показала тривогу, а оновити стан не вдається (немає мережі,
 * API не відповідає): час тієї перевірки, інакше null.
 */
export function staleAlertSince(now = Date.now()) {
  const a = state.airAlert;
  if (!a?.level) return null;
  const age = now - a.checkedAt;
  return age > ALERT_STALE_MS && age < ALERT_UNKNOWN_MAX_MS ? a.checkedAt : null;
}
