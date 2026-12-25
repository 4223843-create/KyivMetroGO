// ══ FEATURE: ВИХОДИ З ЛІФТАМИ (Налаштування → Доступність) ══
// Linka 2026-12-23: один вибір тумблер «Потрібен ліфт» + «Спецпідйомник теж підходить» (pref accessibility).
// Знак на мапі — map/mapInteraction.js. Коли обрано не «ні»:
//   - картка станції підсвічує рядки «вагон / двері» до ліфта, а де ліфта немає — пише про це
//     (renderStation.js);
//   - пошук адреси, зупинки й «Маршрут» ведуть до найближчого виходу з ліфтом, якщо він на станції є;
//   - «Маршрут» показує, куди сідати, лише до вестибюлів з ліфтом.
// Спецпідйомник рахується разом із ліфтом лише з «Спецпідйомник теж підходить».

import { getPref } from '../core/prefs.js';
import { accessibleExits, accessibleVestibules, isAccessiblePos, stationAccessText } from '../domain/exitAccess.js';

/** 'none' | 'hoists' | 'lifts' */
export const accessibilityMode = () => getPref('accessibility');

/** Спецпідйомники показуємо лише з «Спецпідйомник теж підходить». */
export const withHoists = () => accessibilityMode() === 'hoists';

/** Доступність увімкнена: підсвічувати, вести до ліфта, показувати знак. */
export const highlightLifts = () => accessibilityMode() !== 'none';

/** Позиція веде до ліфта (чи спецпідйомника — за налаштуванням знака доступності). */
export const isLiftPos = p => isAccessiblePos(p, withHoists());

/**
 * Виходи станції (номери), до яких є ліфт, якщо налаштування увімкнене, інакше undefined.
 * Порожня множина — на станції ліфта немає.
 * @returns {Set<string>|undefined}
 */
export function liftOnlyExits(s) {
  return highlightLifts() ? accessibleExits(s, withHoists()) : undefined;
}

/**
 * «Потрібен ліфт», а на станції ліфта немає: що там є («сходи», «ескалатор») — для пошуку
 * й «Маршруту», щоб людина не думала, що її ведуть до ліфта. «Немає ліфта» не пишемо,
 * лише що є (Linka 2026-12-24, як рядок під назвою в картці). Інакше ''.
 * @returns {string}
 */
export function noLiftAccessText(s) {
  if (!s || !highlightLifts() || accessibleVestibules(s, withHoists()).size) return '';
  return stationAccessText(s, withHoists());
}
