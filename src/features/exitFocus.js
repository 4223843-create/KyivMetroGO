// ══ FEATURE: КАРТКА З ПОШУКУ АДРЕСИ — ПОТРІБНИЙ ВИХІД ══
// Пошук адреси знає вихід, до якого ближче йти («Левка Лукʼяненка, 21» → Мінська,
// вихід 8). Картка, відкрита з такого рядка, обводить вагон і двері цього виходу
// кольором лінії, а праворуч від них пише (Linka 2026-12-23):
//   ваш вихід 8
//   навігатор ⧉      ← пішохідний маршрут до адреси в обраному застосунку карт
// Відстань пішки тут не пишемо (Linka 2026-12-23).
// Інші виходи не затемнюємо: це скидалося б на «вихід не працює».
// Дотик будь-де по картці прибирає позначки, «назад» повертає (stationSheet.js).
//
// Публічне API:
//   applyExitFocus(body, station, focus, lineColor) → boolean (знайшовся вихід)
//   clearExitFocus(body)
//   EXIT_FOCUS_NAV — клас посилання «навігатор» (дотик по ньому не прибирає позначки)

import { escapeHtml } from '../ui/html.js';
import { addressWalkUrl } from './walkRoute.js';
import { FAR_M } from './stopSearch.js';

/** @typedef {{ slug:string, num:string, m:number, address:string }} ExitFocus */

export const EXIT_FOCUS_NAV = 'exit-focus-nav';

/** Квадрат зі стрілкою — відкриється інший застосунок (Linka 2026-12-23, замість підкреслення). */
const EXTERNAL_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';

/** Вестибюлі (id виходу в картці), до яких належить вихід num. */
function _exitIds(station, num) {
  return Object.entries(station.exits_catalog || {})
    .filter(([, v]) => (v.exit_numbers || v.numbered_exits || []).some(e => String(e.num) === String(num)))
    .map(([id]) => id);
}

/** Прибирає обведення й підписи потрібного виходу. */
export function clearExitFocus(body) {
  body?.querySelectorAll('.exit-focus-side').forEach(el => el.remove());
  body?.querySelectorAll('.position-row.exit-focus').forEach(el => {
    el.classList.remove('exit-focus');
    /** @type {HTMLElement} */ (el).style.removeProperty('--exit-focus-color');
  });
}

/** Ставить підпис праворуч від останньої пари «вагон / двері» рядка. */
function _placeSide(row, side) {
  const targets = row.querySelectorAll('.fav-tap-target');
  const last = /** @type {HTMLElement|null} */ (targets[targets.length - 1]);
  if (!last) return;
  side.style.left = `${last.offsetLeft + last.offsetWidth + 10}px`;
}

/**
 * Позначає потрібний вихід у відкритій картці.
 * @param {HTMLElement} body — #sheetBody
 * @param {any} station
 * @param {ExitFocus|null} focus
 * @param {string} lineColor — колір цифр на пілюлях (lineTextColor)
 * @returns {boolean} у картці є рядки цього виходу
 */
export function applyExitFocus(body, station, focus, lineColor) {
  clearExitFocus(body);
  if (!body || !focus || focus.slug !== station?.slug) return false;
  const ids = new Set(_exitIds(station, focus.num));
  const all = [...body.querySelectorAll('.position-row[data-exit-id]')]
    .filter(r => ids.has(/** @type {HTMLElement} */ (r).dataset.exitId || ''));
  // «Потрібен ліфт»: якщо до виходу є рядок біля ліфта, позначаємо лише його
  const acc  = all.filter(r => r.classList.contains('position-row-acc'));
  const rows = acc.length ? acc : all;
  if (!rows.length) return false;
  // Далі 5 км від метро — громадським транспортом (Linka 2026-12-24)
  const url = addressWalkUrl(focus.address, undefined, focus.m > FAR_M);
  const sideHtml = `<span>ваш вихід ${escapeHtml(focus.num)}</span>`
    + `<a class="${EXIT_FOCUS_NAV}" href="${escapeHtml(url)}" target="_blank" rel="noopener"`
    + ` aria-label="Маршрут до ${escapeHtml(focus.address)}">навігатор${EXTERNAL_ICON}</a>`;
  for (const row of /** @type {HTMLElement[]} */ (rows)) {
    row.classList.add('exit-focus');
    row.style.setProperty('--exit-focus-color', lineColor);
    const side = document.createElement('div');
    side.className = 'exit-focus-side';
    side.innerHTML = sideHtml;
    row.appendChild(side);
    _placeSide(row, side);
  }
  // Картку могли ще не показати (ширини 0) — перераховуємо в наступному кадрі
  requestAnimationFrame(() => body.querySelectorAll('.position-row.exit-focus').forEach(row => {
    const side = /** @type {HTMLElement|null} */ (row.querySelector('.exit-focus-side'));
    if (side) _placeSide(row, side);
  }));
  return true;
}
