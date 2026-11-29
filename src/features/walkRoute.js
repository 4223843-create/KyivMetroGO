// ══ FEATURE: «ПРОКЛАСТИ МАРШРУТ» ДО ВИХОДУ МЕТРО ══
// Посилання на пішохідний маршрут до виходу станції — саме до координат
// виходу з stations.json, а не до центру станції. Застосунок карт — у
// налаштуваннях (routeMapsApp), типово Google Maps: сторінка не може
// дізнатися, яка карта в людини за замовчуванням.
//   Google Maps — від знайденої адреси (або від поточного місця, якщо адресу
//                 підставила кнопка геолокації); на iPhone і Android посилання
//                 відкриває застосунок, якщо він встановлений, інакше сайт
//   Apple Maps  — лише iPhone / iPad, так само
//   OsmAnd      — від поточного місця (OsmAnd приймає лише координати):
//                 Android — osmand.navigation:q=…, бо посилання osmand.net/map
//                 Android без підтвердження домену відкриває в браузері;
//                 iPhone / ПК — osmand.net/map/navigate (універсальне посилання
//                 застосунку, без нього — маршрут на сайті OsmAnd), пішки
//
// Публічне API:
//   IS_APPLE
//   exitCoordinates(slug, num) → [lng, lat] | null
//   walkRouteUrl(origin, [lng, lat], app?) → string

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
  const catalog = state.stationsData?.[slug]?.exits_catalog;
  if (!catalog) return null;
  const vestibules = Object.values(catalog);
  const withCoords = list => list.find(e => e.coordinates?.length === 2)?.coordinates ?? null;

  const home = vestibules.find(v => v.exit_numbers?.some(e => String(e.num) === String(num)));
  if (home) {
    const exact = home.exit_numbers.find(e => String(e.num) === String(num));
    if (exact?.coordinates?.length === 2) return exact.coordinates;
    const sameVestibule = withCoords(home.exit_numbers);
    if (sameVestibule) return sameVestibule;
  }
  for (const v of vestibules) {
    const c = withCoords(v.exit_numbers ?? []);
    if (c) return c;
  }
  return null;
}

const IS_ANDROID = /Android/i.test(navigator.userAgent);

/** Застосунок карт для маршруту: 'google' | 'apple' | 'osmand'. */
function _mapsApp() {
  const app = getPref('routeMapsApp');
  return app === 'apple' && !IS_APPLE ? 'google' : app;
}

/**
 * Посилання на пішохідний маршрут.
 * @param {string}           origin — адреса відправлення («вулиця Йорданська, 5, Київ»);
 *                                    '' — від поточного місця
 * @param {[number, number]} coords — [lng, lat] виходу
 * @param {'apple'|'google'} [app]
 */
export function walkRouteUrl(origin, [lng, lat], app = _mapsApp()) {
  const dest = `${lat},${lng}`;
  const from = encodeURIComponent(origin);
  if (app === 'apple') {
    return `https://maps.apple.com/?${origin ? `saddr=${from}&` : ''}daddr=${dest}&dirflg=w`;
  }
  if (app === 'osmand') {
    return IS_ANDROID
      ? `osmand.navigation:q=${dest}`
      : `https://osmand.net/map/navigate/?end=${dest}&profile=pedestrian`;
  }
  return `https://www.google.com/maps/dir/?api=1${origin ? `&origin=${from}` : ''}&destination=${dest}&travelmode=walking`;
}
