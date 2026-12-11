// ══ ПОВІТРЯНА ТРИВОГА І ЗАКРИТІ ПІД ЧАС НЕЇ СТАНЦІЇ ══
// Під час тривоги в Києві частина станцій не працює (наземна ділянка червоної
// лінії Дніпро – Лісова). Які саме — у stations.json → alert_closures:
//   [{ stations: [slug…], levels?: ["yellow","red"], note, detail? }]
// levels не вказано — станції закриті під час будь-якої тривоги.
// Стан тривоги — services/airAlert.js (API «Київ Цифровий»). Немає свіжих даних
// (немає мережі, API не відповідає) — нічого не закриваємо, щоб не вводити в оману.

import { state } from '../core/state.js';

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

/** Дані про тривогу старші за це — вважаємо, що не знаємо, чи вона є. */
export const ALERT_STALE_MS = 3 * 60 * 1000;

/** Поточний рівень тривоги або null (немає тривоги чи немає свіжих даних). */
export function currentAlertLevel(now = Date.now()) {
  const a = state.airAlert;
  if (!a || now - a.checkedAt > ALERT_STALE_MS) return null;
  return a.level;
}

/** Правило alert_closures, що зараз закриває станцію, або null. */
export function alertClosureFor(s, now = Date.now()) {
  if (!s) return null;
  const level = currentAlertLevel(now);
  if (!level) return null;
  return (state.alertClosures || []).find(rule =>
    rule.stations?.includes(s.slug) &&
    (!rule.levels?.length || rule.levels.includes(level) || (level === 'unknown' && rule.levels.includes('red')))
  ) || null;
}

export const isStationAlertClosed = (s, now) => !!alertClosureFor(s, now);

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
