// ══ МАРШРУТИ БІЛЯ ВИХОДІВ, ЯКІ ЗАРАЗ НЕ ХОДЯТЬ ══
// Linka, 2026-12-26: рядок такого маршруту блідий, тап каже, коли перший рейс.
// Години — з ground-stops.json; панель виходів показуємо одразу, а рядки
// приглушуємо, щойно файл завантажиться, і далі щохвилини.
import { appNow }               from '../core/clock.js';
import { normalizeSearchText }  from '../data/exitSearch.js';
import { idleRoute, idleText }  from '../domain/idleRoutes.js';
import { groundStopsData, groundStopsReady } from './stopSearch.js';

const CHECK_MS = 60 * 1000;

/** Номери маршрутів у рядку й чи ходить кожен (null — ходить). */
function _chips(row, slug, data, now) {
  const stop = row.closest('.exit-stop')?.dataset.stop;
  return [...row.querySelectorAll('.exit-route-chip')].map(chip => {
    const ref = chip.textContent;
    const ends = chip.dataset.ends?.split('|');
    return { chip, ref, idle: idleRoute(data, slug, { kind: row.dataset.kind, ref, ends, stop }, now, normalizeSearchText) };
  });
}

/** Приглушує в панелі виходів маршрути, які зараз не ходять, доки панель відкрита. */
export async function watchIdleRoutes(panel, slug) {
  const rows = panel.querySelectorAll('.exit-routes-group');
  const data = rows.length ? await groundStopsReady() : null;
  if (!data || !panel.isConnected) return;
  const now = appNow();
  for (const row of rows) {
    const chips = _chips(row, slug, data, now);
    for (const { chip, idle } of chips) chip.classList.toggle('is-idle', !!idle);
    row.classList.toggle('is-idle', chips.every(c => c.idle));
  }
  setTimeout(() => watchIdleRoutes(panel, slug), CHECK_MS);
}

/** Підказка на тап по рядку: «перший ~06:16», а де маршрутів кілька — «97: перший ~07:06» про кожен, що не ходить. */
export function idleRowText(row, slug) {
  const data = groundStopsData();
  if (!data) return '';
  const now = appNow();
  const chips = _chips(row, slug, data, now);
  return chips.filter(c => c.idle)
    .map(c => (chips.length > 1 ? `${c.ref}: ` : '') + idleText(c.idle, now)).join('\n');
}
