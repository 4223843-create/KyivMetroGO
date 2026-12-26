// ══ МАРШРУТИ БІЛЯ ВИХОДІВ, ЯКІ ЗАРАЗ НЕ ХОДЯТЬ ══
// Linka, 2026-12-26: під маршрутами зупинки — один рядок «зараз не ходять» без напрямків,
// напрямок і перший рейс — на тап. Години — з ground-stops.json: панель виходів показуємо
// одразу, а рядок з'являється, щойно файл завантажиться, і далі перевіряється щохвилини.
import { normalizeSearchText } from '../data/exitSearch.js';
import { idleRoute, idleText } from '../domain/idleRoutes.js';
import { groundStopsReady, loadedGroundStops } from './stopSearch.js';

const CHECK_MS = 60 * 1000;

/**
 * Коли маршрут знову піде («перший ~06:16»), якщо зараз не ходить.
 * @param {string} slug
 * @param {{ name?: string, towards?: any }} stop — зупинка з connections.stops
 * @returns {string} '' — ходить, скоро почне або години ще (чи взагалі) невідомі
 */
export function idleWhen(slug, stop, kind, ref, now) {
  const data = loadedGroundStops();
  if (!data) return '';
  const at = { kind, ref, ends: stop.towards?.[kind]?.[ref], stop: stop.name };
  const idle = idleRoute(data, slug, at, now, normalizeSearchText);
  return idle ? idleText(idle, now) : '';
}

/** Викликає refresh, коли години завантажаться, і далі щохвилини, доки панель у картці. */
export async function watchIdleRoutes(panel, refresh) {
  if (!await groundStopsReady()) return;
  const check = () => {
    if (!panel.isConnected) return;
    refresh();
    setTimeout(check, CHECK_MS);
  };
  check();
}
