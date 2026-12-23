// ══ FEATURE: ВИХОДИ З ЛІФТАМИ (Налаштування → Доступність) ══
// Linka 2026-12-23: один вибір «Потрібен ліфт?»: Так / Ні / І ліфт, і спецпідйомник (pref accessibility).
// Знак на мапі — map/mapInteraction.js. Коли обрано не «ні»:
//   - картка станції підсвічує рядки «вагон / двері» до ліфта, а де ліфта немає — пише про це
//     (renderStation.js);
//   - пошук адреси, зупинки й «Маршрут» ведуть до найближчого виходу з ліфтом, якщо він на станції є;
//   - «Маршрут» показує, куди сідати, лише до вестибюлів з ліфтом.
// Спецпідйомник рахується разом із ліфтом лише у варіанті «І ліфт, і спецпідйомник».

import { getPref } from '../core/prefs.js';
import { accessibleVestibules, isAccessiblePos } from '../domain/exitAccess.js';

/** 'none' | 'hoists' | 'lifts' */
export const accessibilityMode = () => getPref('accessibility');

/** Спецпідйомники показуємо лише у варіанті «І ліфт, і спецпідйомник». */
export const withHoists = () => accessibilityMode() === 'hoists';

/** Доступність увімкнена: підсвічувати, вести до ліфта, показувати знак. */
export const highlightLifts = () => accessibilityMode() !== 'none';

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
