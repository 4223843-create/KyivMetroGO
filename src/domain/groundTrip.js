// ══ ДО ЗУПИНКИ НАЗЕМНОГО ТРАНСПОРТУ: метро + один маршрут ══
// Linka (2026-12-17): «вводжу зупинку, натискаю Маршрут — додаток каже, до якої
// станції метро доїхати і на який автобус в який бік пересісти».
// Чисті функції без DOM. Дані — public/ground-stops.json (міський ГІС, маршрутки — OSM):
//   stops:  [{ name, lon, lat, near: [[slug, вихід, метри пішки], …] }]
//   routes: [вид, номер, кінцева, [індекси зупинок по порядку], near кожної зупинки (після mergeTwinStops)]
// Напрямок відомий з порядку зупинок: сідаємо на зупинці, що в маршруті
// стоїть раніше за потрібну. Розкладів немає — час орієнтовний.

/** Від виходу метро до зупинки посадки — не далі (метри пішки, орієнтовно). */
export const BOARD_MAX_M = 600;
/** Від метро до зупинки пішки без транспорту — не далі. */
const WALK_ONLY_MAX_M = 1200;
/** Пішки, м/с (~4,5 км/год, як у пошуку адрес). */
const WALK_MPS = 1.25;
/** Наземний транспорт між зупинками, м/с (~20 км/год) + стоянка на кожній. */
const RIDE_MPS = 5.5;
const DWELL_S = 20;
/** Очікування, якщо інтервалу маршруту немає: 0–10 хв, у середньому 5. */
const WAIT_AVG_S = 300;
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

/** @typedef {(slug:string, exit:string, m:number) => ({ num:string, m:number } | null)} OpenExit */

const _sameExit = (slug, exit, m) => ({ num: exit, m });
const _always = () => true;

/** i-та зупинка маршруту з виходами метро саме того боку вулиці, де він їде (злиті двійники). */
const _side = (stops, seq, nears, i) => nears ? { near: nears[i] } : stops[seq[i]];

/**
 * Виходи метро біля зупинки, лише працюючі станції; закритий вихід замінено відкритим.
 * @returns {Array<[string, string, number]>}
 */
function _openNear(stop, isOpen, openExit) {
  /** @type {Array<[string, string, number]>} */
  const out = [];
  for (const [slug, exit, m] of stop?.near || []) {
    if (!isOpen(slug)) continue;
    const ok = openExit(slug, String(exit), m);
    if (ok) out.push([slug, ok.num, ok.m]);
  }
  return out;
}

/**
 * Варіанти дістатися зупинки dest від метро.
 * @param {{ stops:any[], routes:any[] }} data
 * @param {number} dest — індекс зупинки
 * @param {{ night?: boolean, isOpen?: (slug:string) => boolean, openExit?: OpenExit, now?: Date }} [opts]
 *   night — нічні маршрути (…Н) теж; isOpen — станція працює;
 *   openExit — заміна закритого виходу відкритим (null — виходу нема)
 * @returns {Array<{ slug:string, exit:string, walkM:number, s:number, lo:number, hi:number,
 *   ride?: { kind:string, ref:string, to:string, board:number, stops:number, s:number } }>}
 *   Відсортовано за часом без метро (пішки + очікування + поїздка).
 */
export function groundOptions(data, dest, { night = false, isOpen = () => true, openExit = _sameExit, now = new Date() } = {}) {
  const stops = data?.stops;
  if (!stops?.[dest]) return [];
  /** @type {Map<string, any>} найкращий варіант на кожну пару станція+маршрут */
  const best = new Map();
  const keep = (key, opt) => { if (!best.has(key) || best.get(key).s > opt.s) best.set(key, opt); };

  // Пішки від метро, якщо зупинка близько
  for (const [slug, exit, m] of _openNear(stops[dest], isOpen, openExit)) {
    if (m > WALK_ONLY_MAX_M) continue;
    const s = m / WALK_MPS;
    keep(`${slug}|walk`, { slug, exit: String(exit), walkM: m, s, lo: s, hi: s });
  }

  for (const [kind, ref, to, seq, nears] of data.routes || []) {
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
      for (const [slug, exit, m] of _openNear(_side(stops, seq, nears, i), isOpen, openExit)) {
        if (m > BOARD_MAX_M) continue;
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
 * @param {{ night?: boolean, isOpen?: (slug:string) => boolean, openExit?: OpenExit, now?: Date }} [opts]
 * @returns {Array<{ slug:string, exit:string, walkM:number, s:number, lo:number, hi:number,
 *   ride?: { kind:string, ref:string, to:string, board:number, alight:number, stops:number, s:number } }>}
 *   Відсортовано за часом до входу в метро.
 */
export function groundOptionsFrom(data, origin, { night = false, isOpen = () => true, openExit = _sameExit, now = new Date() } = {}) {
  const stops = data?.stops;
  if (!stops?.[origin]) return [];
  /** @type {Map<string, any>} */
  const best = new Map();
  const keep = (key, opt) => { if (!best.has(key) || best.get(key).s > opt.s) best.set(key, opt); };

  for (const [slug, exit, m] of _openNear(stops[origin], isOpen, openExit)) {
    if (m > WALK_ONLY_MAX_M) continue;
    const s = m / WALK_MPS;
    keep(`${slug}|walk`, { slug, exit: String(exit), walkM: m, s, lo: s, hi: s });
  }

  for (const [kind, ref, to, seq, nears] of data.routes || []) {
    if (!night && _isNight(ref)) continue;
    const j = seq.indexOf(origin);
    const wait = _wait(data, kind, ref, now);
    if (j < 0 || j === seq.length - 1) continue;
    let road = 0;
    for (let i = j + 1; i < seq.length; i++) {
      road += _dist(stops[seq[i - 1]], stops[seq[i]]) * ROAD_K;
      const n = i - j;
      const rideS = road / RIDE_MPS + n * DWELL_S;
      for (const [slug, exit, m] of _openNear(_side(stops, seq, nears, i), isOpen, openExit)) {
        if (m > BOARD_MAX_M) continue;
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

/** Однакові назви ближче за це — одна зупинка в два боки (Linka 2026-12-18). */
const TWIN_MAX_M = 250;

/**
 * Об'єднує зупинки-двійники: та сама назва (без регістру, лапок і латинських
 * літер-двійників — norm) ближче ніж TWIN_MAX_M. Лишається перша, маршрути
 * обох указують на неї, near — найкоротша відстань до кожної станції. Відстань
 * саме зі свого боку вулиці маршрут несе з собою (п'ятий елемент).
 * @param {Array<{name:string, lon:number, lat:number, near:any[]}>} stops
 * @param {any[]} routes — [вид, номер, кінцева, seq]
 * @param {(name:string) => string} norm
 * @returns {{ stops: any[], routes: any[] }} нові масиви (індекси перенумеровано)
 */
export function mergeTwinStops(stops, routes, norm) {
  const byName = new Map();
  const target = stops.map((st, i) => {
    const key = norm(st.name);
    const list = byName.get(key) ?? [];
    const twin = list.find(j => _dist(stops[j], st) <= TWIN_MAX_M);
    if (twin == null) { list.push(i); byName.set(key, list); return i; }
    return twin;
  });
  const newIdx = new Map();
  const out = [];
  stops.forEach((st, i) => {
    if (target[i] !== i) return;
    newIdx.set(i, out.length);
    out.push({ ...st, near: [...(st.near || [])] });
  });
  stops.forEach((st, i) => {
    if (target[i] === i) return;
    const keep = out[newIdx.get(target[i])];
    for (const n of st.near || []) {
      const k = keep.near.findIndex(x => x[0] === n[0]);
      if (k < 0) keep.near.push(n);
      else if (n[2] < keep.near[k][2]) keep.near[k] = n;
    }
    keep.near.sort((a, b) => a[2] - b[2]);
    keep.near = keep.near.slice(0, 3);
  });
  const remap = i => newIdx.get(target[i]);
  const outRoutes = routes.map(([kind, ref, to, seq]) => {
    const s2 = [], nears = [];
    for (const i of seq) {
      const j = remap(i);
      if (s2[s2.length - 1] === j) continue;
      s2.push(j);
      nears.push(stops[i].near || []);
    }
    return [kind, ref, to, s2, nears];
  });
  return { stops: out, routes: outRoutes };
}

/**
 * Об'їзд наземним транспортом між двома станціями метро — коли метро між ними
 * не їде (розрив руху, тривога). Одним маршрутом: сідаємо біля станції x
 * (≤ BOARD_MAX_M від виходу), виходимо біля станції y (≤ BOARD_MAX_M).
 * @param {{ stops:any[], routes:any[] }} data
 * @param {{ night?: boolean, openExit?: OpenExit }} [opts]
 * @returns {Map<string, { x:string, exitX:string, walkX:number, y:string, exitY:string, walkY:number,
 *   s:number, lo:number, hi:number,
 *   ride:{ kind:string, ref:string, to:string, board:number, alight:number, stops:number, s:number } }>}
 *   ключ 'x|y' — найшвидший варіант для пари станцій
 */
export function groundBridges(data, { night = false, openExit = _sameExit } = {}) {
  const stops = data?.stops;
  const out = new Map();
  if (!stops) return out;
  for (const [kind, ref, to, seq, nears] of data.routes || []) {
    if (!night && _isNight(ref)) continue;
    for (let i = 0; i < seq.length - 1; i++) {
      const boardNear = _openNear(_side(stops, seq, nears, i), _always, openExit).filter(n => n[2] <= BOARD_MAX_M);
      if (!boardNear.length) continue;
      let road = 0;
      for (let j = i + 1; j < seq.length; j++) {
        road += _dist(stops[seq[j - 1]], stops[seq[j]]) * ROAD_K;
        const n = j - i;
        const rideS = road / RIDE_MPS + n * DWELL_S;
        for (const [y, exitY, mY] of _openNear(_side(stops, seq, nears, j), _always, openExit)) {
          if (mY > BOARD_MAX_M) continue;
          for (const [x, exitX, mX] of boardNear) {
            if (x === y) continue;
            const walkS = (mX + mY) / WALK_MPS;
            const s = walkS + WAIT_AVG_S + rideS;
            const key = `${x}|${y}`;
            if (out.has(key) && out.get(key).s <= s) continue;
            out.set(key, {
              x, exitX: String(exitX), walkX: mX, y, exitY: String(exitY), walkY: mY,
              s, lo: walkS + rideS, hi: walkS + WAIT_MAX_S + rideS,
              ride: { kind, ref, to, board: seq[i], alight: seq[j], stops: n, s: rideS },
            });
          }
        }
      }
    }
  }
  return out;
}
