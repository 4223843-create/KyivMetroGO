// ══ ВКЛАДКИ «ПОШУК» / «МАРШРУТ» (Linka, 2026-12-18) ══
// Дві окремі шторки показуються як одна з двома вкладками в шапці. Перемикання
// миттєве (без анімації виїзду) і не додає кроку в «Назад»: «назад» з будь-якої
// вкладки веде туди, звідки відкрили пошук чи маршрут.

import { markTabSwitch } from './sheetNav.js';

/** @typedef {'search'|'route'} SheetTab */

/**
 * Розмітка вкладок для шапки шторки.
 * @param {SheetTab} active
 */
export function sheetTabsHtml(active) {
  const tab = (id, label) => {
    const on = id === active;
    return `<button type="button" class="sheet-tab${on ? ' is-active' : ''}" role="tab" data-tab="${id}" aria-selected="${on}"${on ? ' tabindex="-1"' : ''}>${label}</button>`;
  };
  return `<div class="sheet-tabs" role="tablist" aria-label="Пошук чи маршрут">${tab('search', 'Пошук')}${tab('route', 'Маршрут')}</div>`;
}

/**
 * Тапи по вкладках у шапці шторки.
 * @param {HTMLElement} sheetEl
 * @param {() => void} beforeLeave — прибрати клавіатуру й підлаштування під неї
 */
export function bindSheetTabs(sheetEl, beforeLeave) {
  sheetEl.querySelector('.sheet-tabs')?.addEventListener('click', e => {
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('.sheet-tab'));
    if (!btn || btn.classList.contains('is-active')) return;
    e.stopPropagation();
    beforeLeave();
    switchSheetTab(/** @type {SheetTab} */ (btn.dataset.tab));
  });
}

/** @param {SheetTab} tab */
async function switchSheetTab(tab) {
  const root = document.documentElement;
  root.classList.add('sheet-tab-switching');
  try {
    if (tab === 'route') {
      const m = await import('../features/routeCalc.js');
      markTabSwitch();
      m.openRouteTab();
    } else {
      const m = await import('../features/search.js');
      markTabSwitch();
      m.openSearchSheet({ keepQuery: true });
    }
  } catch (err) {
    console.warn('[tabs] вкладка не відкрилась:', err);
  }
  // Попередня шторка вже прихована без анімації — повертаємо анімацію шторкам
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('sheet-tab-switching')));
}
