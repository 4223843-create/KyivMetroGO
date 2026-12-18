// ══ ДО ЗУПИНКИ НАЗЕМНОГО ТРАНСПОРТУ: метро + один маршрут ══
// Linka (2026-12-17): «вводжу зупинку, натискаю Маршрут — додаток каже, до якої
// станції метро доїхати і на який автобус в який бік пересісти».
// Чисті функції без DOM. Дані — public/ground-stops.json (OSM):
//   stops:  [{ name, lon, lat, near: [[slug, вихід, метри пішки], …] }]
//   routes: [вид, номер, кінцева, [індекси зупинок по порядку]]
// Напрямок відомий з порядку зупинок: сідаємо на зупинці, що в маршруті
// стоїть раніше за потрібну. Розкладів немає — час орієнтовний.

/** Від виходу метро до зупинки посадки — не далі (метри пішки, орієнтовно). */
export const BOARD_MAX_M = 600;
/** Від метро до зупинки пішки без транспорту — не далі. */
export const WALK_ONLY_MAX_M = 1200;
/** Пішки, м/с (~4,5 км/год, як у пошуку адрес). */
export const WALK_MPS = 1.25;
/** Наземний транспорт між зупинками, м/с (~20 км/год) + стоянка на кожній. */
export const RIDE_MPS = 5.5;
export const DWELL_S = 20;
/** Очікування, якщо інтервалу маршруту немає: 0–10 хв, у середньому 5. */
export const WAIT_AVG_S = 300;
export const WAIT_MAX_S = 600;

const ROAD_K = 1.3;   // пряма між зупинками → дорога

function _dist(a, b) {
  const dx = (a.lon - b.lon) * 111320 * Math.cos(50.45 * Math.PI / 180);
  const dy = (a.lat - b.lat) * 110540;
  return Math.hypot(dx, dy);
}

const _isNight = ref => /Н$/i.test(ref);

/**
 * Інтервал маршруту зараз (хв) з розкладу Київпастрансу (GTFS, ground-intervals.py):
 * data.intervals["вид|номер"] = [пік, день, вечір, вихідні]. null — даних немає.
 * Пік — будні 7–10 і 17–20, день — 10–17, вечір — 20–23 (і до 7), вихідні — субота й неділя.
 * @param {{ intervals?: Record<string, Array<number|null>> }} data
 */
export function routeInterval(data, kind, ref, now = new Date()) {
  const v = data?.intervals?.[`${kind}|${ref}`];
  if (!v) return null;
  const h = now.getHours(), wd = now.getDay();
  const weekend = wd === 0 || wd === 6;
  const i = weekend ? 3 : (h >= 7 && h < 10) || (h >= 17 && h < 20) ? 0 : h >= 10 && h < 17 ? 1 : 2;
  // Немає значення для цього періоду — найближчий схожий
  const order = [[0, 1, 2, 3], [1, 0, 2, 3], [2, 1, 0, 3], [3, 1, 2, 0]][i];
  for (const k of order) if (v[k]) return v[k];
  return null;
}

/** Очікування на зупинці, с: з інтервалом — у середньому пів інтервалу, найдовше — інтервал. */
function _wait(data, kind, ref, now) {
  const iv = routeInterval(data, kind, ref, now);
  return iv ? { avg: iv * 30, max: iv * 60, iv } : { avg: WAIT_AVG_S, max: WAIT_MAX_S, iv: null };
}

/**
 * Варіанти дістатися зупинки dest від метро.
 * @param {{ stops:any[], routes:any[] }} data
 * @param {number} dest — індекс зупинки
 * @param {{ night?: boolean, isOpen?: (slug:string) => boolean, now?: Date }} [opts]
 *   night — нічні маршрути (…Н) теж; isOpen — станція працює
 * @returns {Array<{ slug:string, exit:string, walkM:number, s:number, lo:number, hi:number,
 *   ride?: { kind:string, ref:string, to:string, board:number, stops:number, s:number } }>}
 *   Відсортовано за часом без метро (пішки + очікування + поїздка).
 */
export function groundOptions(data, dest, { night = false, isOpen = () => true, now = new Date() } = {}) {
  const stops = data?.stops;
  if (!stops?.[dest]) return [];
  /** @type {Map<string, any>} найкращий варіант на кожну пару станція+маршрут */
  const best = new Map();
  const keep = (key, opt) => { if (!best.has(key) || best.get(key).s > opt.s) best.set(key, opt); };

  // Пішки від метро, якщо зупинка близько
  for (const [slug, exit, m] of stops[dest].near || []) {
    if (m > WALK_ONLY_MAX_M || !isOpen(slug)) continue;
    const s = m / WALK_MPS;
    keep(`${slug}|walk`, { slug, exit: String(exit), walkM: m, s, lo: s, hi: s });
  }

  for (const [kind, ref, to, seq] of data.routes || []) {
    if (!night && _isNight(ref)) continue;
    const j = seq.indexOf(dest);
    const wait = _wait(data, kind, ref, now);
    if (j < 1) continue;
    // Поїздка від кожної попередньої зупинки: накопичуємо відстань назад від dest
    let road = 0;
    for (let i = j - 1; i >= 0; i--) {
      road += _dist(stops[seq[i]], stops[seq[i + 1]]) * ROAD_K;
      const n = j - i;
      const rideS = road / RIDE_MPS + n * DWELL_S;
      for (const [slug, exit, m] of stops[seq[i]].near || []) {
        if (m > BOARD_MAX_M || !isOpen(slug)) continue;
        const walkS = m / WALK_MPS;
        keep(`${slug}|${kind}|${ref}`, {
          slug, exit: String(exit), walkM: m,
          s: walkS + wait.avg + rideS, lo: walkS + rideS, hi: walkS + wait.max + rideS,
          ride: { kind, ref, to, board: seq[i], stops: n, s: rideS, wait },
        });
      }
    }
  }
  return [...best.values()].sort((a, b) => a.s - b.s);
}

/**
 * Зворотний напрямок: варіанти дістатися від зупинки origin до метро
 * (Linka, 2026-12-18: «від зупинки до ближчої станції метро або конкретної»).
 * Сідаємо на origin, виходимо на будь-якій пізнішій зупинці маршруту, від якої
 * до виходу метро ≤ BOARD_MAX_M; або йдемо пішки, якщо метро близько.
 * @param {{ stops:any[], routes:any[] }} data
 * @param {number} origin — індекс зупинки
 * @param {{ night?: boolean, isOpen?: (slug:string) => boolean, now?: Date }} [opts]
 * @returns {Array<{ slug:string, exit:string, walkM:number, s:number, lo:number, hi:number,
 *   ride?: { kind:string, ref:string, to:string, board:number, alight:number, stops:number, s:number } }>}
 *   Відсортовано за часом до входу в метро.
 */
export function groundOptionsFrom(data, origin, { night = false, isOpen = () => true, now = new Date() } = {}) {
  const stops = data?.stops;
  if (!stops?.[origin]) return [];
  /** @type {Map<string, any>} */
  const best = new Map();
  const keep = (key, opt) => { if (!best.has(key) || best.get(key).s > opt.s) best.set(key, opt); };

  for (const [slug, exit, m] of stops[origin].near || []) {
    if (m > WALK_ONLY_MAX_M || !isOpen(slug)) continue;
    const s = m / WALK_MPS;
    keep(`${slug}|walk`, { slug, exit: String(exit), walkM: m, s, lo: s, hi: s });
  }

  for (const [kind, ref, to, seq] of data.routes || []) {
    if (!night && _isNight(ref)) continue;
    const j = seq.indexOf(origin);
    const wait = _wait(data, kind, ref, now);
    if (j < 0 || j === seq.length - 1) continue;
    let road = 0;
    for (let i = j + 1; i < seq.length; i++) {
      road += _dist(stops[seq[i - 1]], stops[seq[i]]) * ROAD_K;
      const n = i - j;
      const rideS = road / RIDE_MPS + n * DWELL_S;
      for (const [slug, exit, m] of stops[seq[i]].near || []) {
        if (m > BOARD_MAX_M || !isOpen(slug)) continue;
        const walkS = m / WALK_MPS;
        keep(`${slug}|${kind}|${ref}`, {
          slug, exit: String(exit), walkM: m,
          s: walkS + wait.avg + rideS, lo: walkS + rideS, hi: walkS + wait.max + rideS,
          ride: { kind, ref, to, board: origin, alight: seq[i], stops: n, s: rideS, wait },
        });
      }
    }
  }
  return [...best.values()].sort((a, b) => a.s - b.s);
}
