// ══ МАРШРУТИ БІЛЯ СТАНЦІЇ, ЯКІ ЗАРАЗ НЕ ХОДЯТЬ ══
import { rideWait } from './groundTrip.js';

/** Перший рейс уже за чверть години — маршрут не позначаємо. */
const SOON_S = 15 * 60;
/** Години, коли з наземного транспорту ходять лише нічні автобуси: тоді не ходить і те, на що розкладу немає. */
const NIGHT_FROM = 1, NIGHT_TO = 5;

const ON_DAY = ['у неділю', 'у понеділок', 'у вівторок', 'у середу', 'у четвер', 'у пʼятницю', 'у суботу'];

/**
 * @typedef {{ kind:string, ref:string, ends?:string[], stop?:string }} RouteAt
 *   ends — кінцеві, до яких маршрут їде звідси (немає — обидва боки); stop — назва зупинки
 *   (немає — найближча до станції)
 * @typedef {{ first:Date|null, pause:boolean }} Idle
 *   first — перший рейс звідси (null — розкладу немає); pause — удень перерва, рейс — наступний
 */

/**
 * Напрямки маршруту, що проходять біля станції, з номером зупинки в кожному.
 * @param {{ stops:any[], routes:any[] }} data
 * @param {string} slug
 * @param {RouteAt} at
 * @param {(name:string) => string} norm
 */
function _passes(data, slug, { kind, ref, ends, stop }, norm) {
  const name = stop && norm(stop);
  /** @type {Array<[any[], number]>} */
  const out = [];
  for (const route of data.routes) {
    const [k, r, to, seq, nears] = route;
    if (k !== kind || r !== ref || (ends?.length && !ends.includes(to))) continue;
    let best = -1, bestM = Infinity;
    seq.forEach((idx, i) => {
      const near = (nears ? nears[i] : data.stops[idx].near) || [];
      const m = near.find(n => n[0] === slug)?.[2] ?? Infinity;
      if (name ? norm(data.stops[idx].name) !== name : m === Infinity) return;
      if (best < 0 || m < bestM) { best = i; bestM = m; }
    });
    if (best >= 0) out.push([route, best]);
  }
  return out;
}

/**
 * Маршрут біля станції зараз не ходить?
 * @param {{ stops:any[], routes:any[], intervals?:any, hours?:any }} data — ground-stops.json (features/stopSearch.js)
 * @param {string} slug
 * @param {RouteAt} at
 * @param {Date} now
 * @param {(name:string) => string} norm — назва зупинки без регістру й лапок
 * @returns {Idle|null} null — ходить, скоро почне або невідомо
 */
export function idleRoute(data, slug, at, now, norm) {
  const waits = _passes(data, slug, at, norm).map(([route, i]) => rideWait(data, route, i, now));
  const night = now.getHours() >= NIGHT_FROM && now.getHours() < NIGHT_TO;
  if (!waits.length || !waits.every(w => !w || (w.first && (w.known ? w.avg > SOON_S : night)))) return null;
  const next = waits.filter(w => w?.known).sort((a, b) => a.avg - b.avg)[0];
  return { first: next?.first ?? null, pause: !!next?.pause };
}

const _midnight = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * Коли маршрут знову піде: «перший ~06:16», «перший у понеділок ~06:16», після перерви — «наступний ~15:10».
 * @param {Idle} idle
 * @param {Date} now
 */
export function idleText({ first, pause }, now) {
  if (!first) return 'розкладу немає';
  const days = Math.round((_midnight(first) - _midnight(now)) / 86400000);
  const hhmm = [first.getHours(), first.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
  return `${pause ? 'наступний' : 'перший'}${days > 1 ? ` ${ON_DAY[first.getDay()]}` : ''} ~${hhmm}`;
}
