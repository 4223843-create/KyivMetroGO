// ══ FEATURE: «ПРОКЛАСТИ МАРШРУТ» ДО ВИХОДУ МЕТРО ══
// Посилання на пішохідний маршрут від знайденої адреси до виходу станції —
// саме до координат виходу з stations.json, а не до центру станції.
//   iPhone / iPad → Apple Maps (maps.apple.com відкриває системні Карти)
//   Android / ПК  → Google Maps (в APK відкривається застосунок Google Maps,
//                   якщо він встановлений, інакше браузер)
//
// Публічне API:
//   exitCoordinates(slug, num) → [lng, lat] | null
//   walkRouteUrl(origin, [lng, lat]) → string

import { state } from '../core/state.js';

const IS_APPLE = /iPhone|iPad|iPod/.test(navigator.userAgent)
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

/**
 * Посилання на пішохідний маршрут.
 * @param {string}           origin — адреса відправлення («вулиця Йорданська, 5, Київ»)
 * @param {[number, number]} coords — [lng, lat] виходу
 */
export function walkRouteUrl(origin, [lng, lat]) {
  const dest = `${lat},${lng}`;
  const from = encodeURIComponent(origin);
  return IS_APPLE
    ? `https://maps.apple.com/?saddr=${from}&daddr=${dest}&dirflg=w`
    : `https://www.google.com/maps/dir/?api=1&origin=${from}&destination=${dest}&travelmode=walking`;
}
