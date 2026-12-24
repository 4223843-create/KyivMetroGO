// ══ FEATURE: «ПРОКЛАСТИ МАРШРУТ» ДО ВИХОДУ МЕТРО ══
// Посилання на пішохідний маршрут до виходу станції — саме до координат
// виходу з stations.json, а не до центру станції. Застосунок карт — у
// налаштуваннях (routeMapsApp), типово Google Maps: сторінка не може
// дізнатися, яка карта в людини за замовчуванням.
//   Google Maps — від знайденої адреси (або від поточного місця, якщо адресу
//                 підставила кнопка геолокації); на iPhone і Android посилання
//                 відкриває застосунок, якщо він встановлений, інакше сайт.
//                 Ціль підписана «Станція, вихід N»
//   Apple Maps  — лише iPhone / iPad: точка виходу з назвою, маршрут — кнопкою
//   OsmAnd      — від поточного місця (OsmAnd приймає лише координати), пішки:
//                 Android — osmand.api://navigate з назвою точки (посилання
//                 osmand.net/map Android без підтвердження домену відкриває
//                 в браузері); iPhone — точка з назвою osmand.net/map/poi
//                 (маршрут — кнопкою); ПК — сайт osmand.net/map/navigate
//
// Публічне API:
//   IS_APPLE
//   exitCoordinates(slug, num) → [lng, lat] | null
//   exitPoint(slug, num) → { coordinates, num } | null
//   walkRouteUrl(origin, [lng, lat], label?, app?, transit?) → string
//   addressWalkUrl(address, app?, transit?) → string — пішки від поточного місця до адреси
// transit — далі 5 км: громадським транспортом (Linka 2026-12-24) у Google Maps,
// навіть якщо обрано Apple Maps (у ній немає транспорту Києва); OsmAnd його
// не знає — лишається пішки.

import { state } from '../core/state.js';
import { getPref } from '../core/prefs.js';

export const IS_APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/**
 * Координати виходу «num» станції. Якщо у виходу їх немає (Чернігівська 4, 5,
 * Арсенальна 2) — перший вихід того самого вестибюля з координатами, далі —
 * будь-який вихід станції з координатами.
 */
export function exitCoordinates(slug, num) {
  return exitPoint(slug, num)?.coordinates ?? null;
}

/** Те саме, але з номером виходу, куди насправді веде маршрут: { coordinates, num }. */
export function exitPoint(slug, num) {
  const catalog = state.stationsData?.[slug]?.exits_catalog;
  if (!catalog) return null;
  const vestibules = Object.values(catalog);
  const hasCoords = e => e.coordinates?.length === 2;
  const withCoords = list => list.find(hasCoords) ?? null;

  const home = vestibules.find(v => v.exit_numbers?.some(e => String(e.num) === String(num)));
  let exit = null;
  if (home) {
    const exact = home.exit_numbers.find(e => String(e.num) === String(num));
    exit = hasCoords(exact) ? exact : withCoords(home.exit_numbers);
  }
  for (const v of vestibules) exit ??= withCoords(v.exit_numbers ?? []);
  return exit ? { coordinates: exit.coordinates, num: String(exit.num) } : null;
}

const IS_ANDROID = /Android/i.test(navigator.userAgent);

/** Застосунок карт для маршруту: 'google' | 'apple' | 'osmand'. */
function _mapsApp() {
  const app = getPref('routeMapsApp');
  return app === 'apple' && !IS_APPLE ? 'google' : app;
}

/** Для старого формату Google: пробіли як «+» */
const _plus = text => encodeURIComponent(text).replace(/%20/g, '+');

/**
 * Посилання на пішохідний маршрут.
 * @param {string}           origin — адреса відправлення («вулиця Йорданська, 5, Київ»);
 *                                    '' — від поточного місця
 * @param {[number, number]} coords — [lng, lat] виходу
 * @param {string}           [label] — назва точки («Оболонь, вихід 3»), щоб карта
 *                                    не писала «Без назви»
 * @param {'google'|'apple'|'osmand'} [app]
 * @param {boolean} [transit] — громадським транспортом (далеко від метро)
 */
export function walkRouteUrl(origin, [lng, lat], label = '', app = _mapsApp(), transit = false) {
  const dest = `${lat},${lng}`;
  const name = encodeURIComponent(label);
  if (app === 'apple' && transit) app = 'google';
  if (app === 'apple') {
    // Точка з назвою; маршрут до неї — одна кнопка в Картах (так обрала Linka:
    // у посиланні на маршрут Apple Maps не показує назву)
    return `https://maps.apple.com/place?coordinate=${dest}${label ? `&name=${name}` : ''}`;
  }
  if (app === 'osmand') {
    // Android: API OsmAnd — пішки, з назвою точки, від поточного місця
    if (IS_ANDROID) {
      return `osmand.api://navigate?dest_lat=${lat}&dest_lon=${lng}${label ? `&dest_name=${name}` : ''}&profile=pedestrian`;
    }
    // iPhone: лише точка з назвою, маршрут — кнопкою в OsmAnd. iOS-версія при
    // холодному запуску губить посилання на маршрут (обробляє їх до завантаження
    // карти); формат /map/poi чекає на карту — Linka перевірила, він відкривається
    if (IS_APPLE) {
      return `https://osmand.net/map/poi?name=${name || dest}&pin=${dest}#17/${lat}/${lng}`;
    }
    return `https://osmand.net/map/navigate/?end=${dest}&profile=pedestrian`;
  }
  // Старий формат Google Maps: лише в ньому можна підписати точку з координатами
  // («Лук'янівська, вихід 3» замість «Без назви»)
  const from = origin ? `saddr=${_plus(origin)}&` : '';
  return `https://maps.google.com/maps?${from}daddr=${dest}${label ? `+(${_plus(label)})` : ''}&dirflg=${transit ? 'r' : 'w'}`;
}

/**
 * Пішохідний маршрут від поточного місця до адреси (картка з пошуку адреси,
 * «навігатор»). OsmAnd приймає лише координати, а координат будинків у
 * addresses.json немає — для нього відкриваємо Google Maps.
 * @param {string} address — «вулиця Левка Лукʼяненка, 21»
 * @param {'google'|'apple'|'osmand'} [app]
 * @param {boolean} [transit] — громадським транспортом (будинок далі 5 км від метро)
 */
export function addressWalkUrl(address, app = _mapsApp(), transit = false) {
  const q = `${address}, Київ`;
  const mode = transit ? 'r' : 'w';
  if (app === 'apple' && !transit) return `https://maps.apple.com/?daddr=${encodeURIComponent(q)}&dirflg=${mode}`;
  return `https://maps.google.com/maps?daddr=${_plus(q)}&dirflg=${mode}`;
}
