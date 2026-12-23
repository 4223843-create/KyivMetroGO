// ══ FEATURE: ВИХОДИ З ЛІФТАМИ (Доступність → «Підсвічувати виходи з ліфтами») ══
// Linka 2026-12-23: замість «Приховати виходи без ліфтів». Коли увімкнено:
//   - картка станції підсвічує рядки «вагон / двері» до ліфта, а де ліфта немає — пише про це
//     (renderStation.js);
//   - пошук адреси, зупинки й «Маршрут» ведуть до найближчого виходу з ліфтом, якщо він на станції є;
//   - «Маршрут» показує, куди сідати, лише до вестибюлів з ліфтом.
// Спецпідйомник рахується разом із ліфтом лише в режимі «ліфти та спецпідйомники».

import { getPref } from '../core/prefs.js';
import { accessibleVestibules, isAccessiblePos } from '../domain/exitAccess.js';

/** Спецпідйомники показуємо лише в режимі «ліфти та спецпідйомники». */
export const withHoists = () => getPref('mapAccessibility') === 'hoists';

export const highlightLifts = () => getPref('highlightLifts');

/** Позиція веде до ліфта (чи спецпідйомника — за налаштуванням знака доступності). */
export const isLiftPos = p => isAccessiblePos(p, withHoists());

/**
 * Вестибюлі станції з ліфтом, якщо налаштування увімкнене, інакше undefined.
 * Порожня множина — на станції ліфта немає.
 * @returns {Set<string>|undefined}
 */
export function liftOnlyVestibules(s) {
  return highlightLifts() ? accessibleVestibules(s, withHoists()) : undefined;
}
