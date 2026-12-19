// ══ «НЕДАВНІ» В ПОРОЖНЬОМУ ПОШУКУ ══
// Linka (2026-12-18): згори порожнього пошуку — 3 останні відкриті станції
// і останній маршрут; нижче — «Усі станції». Станція рахується, як її картку
// відкрили звідки завгодно: з карти, пошуку, вибраного, маршруту (Linka
// 2026-12-19: «нещодавні порожні» — раніше рахувались лише відкриті з пошуку).

import { Storage, STORAGE_KEYS, readJsonArray, readJsonObject } from '../core/storage.js';
import { bus } from '../core/eventBus.js';

const MAX_STATIONS = 3;

/** Станцію відкрили з пошуку — нагору списку недавніх. */
export function rememberStation(slug) {
  if (!slug) return;
  const list = [slug, ...readJsonArray(STORAGE_KEYS.RECENT_STATIONS).filter(s => s !== slug)];
  Storage.set(STORAGE_KEYS.RECENT_STATIONS, JSON.stringify(list.slice(0, MAX_STATIONS)));
}

/** Недавні станції (slug), найновіша перша. */
export function recentStations() {
  return readJsonArray(STORAGE_KEYS.RECENT_STATIONS).filter(s => typeof s === 'string').slice(0, MAX_STATIONS);
}

/** Маршрут між двома станціями пораховано — запам'ятовуємо (без зайвих записів). */
export function rememberRoute(from, to) {
  if (!from || !to) return;
  const cur = recentRoute();
  if (cur?.from === from && cur?.to === to) return;
  Storage.set(STORAGE_KEYS.RECENT_ROUTE, JSON.stringify({ from, to }));
}

/** Останній маршрут { from, to } або null. */
export function recentRoute() {
  const v = readJsonObject(STORAGE_KEYS.RECENT_ROUTE);
  return typeof v.from === 'string' && typeof v.to === 'string' ? { from: v.from, to: v.to } : null;
}

bus.on('station:open', ({ slug } = {}) => rememberStation(slug));
