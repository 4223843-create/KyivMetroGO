// ══ ДО ЗУПИНКИ НАЗЕМНОГО ТРАНСПОРТУ: метро + один маршрут ══
// Linka (2026-12-17): «вводжу зупинку, натискаю Маршрут — додаток каже, до якої
// станції метро доїхати і на який автобус в який бік пересісти».
// Чисті функції без DOM. Дані — public/ground-stops.json (міський ГІС, маршрутки — OSM):
//   stops:  [{ name, lon, lat, near: [[slug, вихід, метри пішки], …] }]
//   routes: [вид, номер, кінцева, [індекси зупинок по порядку], near кожної зупинки (після mergeTwinStops)]
// Напрямок відомий з порядку зупинок: сідаємо на зупинці, що в маршруті
// стоїть раніше за потрібну. Час орієнтовний: з розкладу Київпастрансу — лише інтервали
// (intervals) і години роботи (hours), їх рахує scripts/ground-intervals.py.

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
/** Маршрут без розкладу (маршрутки, приміські): радимо лише в ці години, хвилини від півночі. */
const NO_HOURS = [6 * 60, 22 * 60];
const NO_HOURS_NIGHT = [24 * 60, 29 * 60];   // нічний (…Н): 00:00–05:00
/** Про останній рейс кажемо, якщо до нього не більше (хв)… */
const LAST_SOON_MIN = 60;
/** …а про той, що вже пішов, — не довше (хв), як і про останній поїзд. */
const GONE_MIN = 90;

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

const _plus = (d, s) => new Date(d.getTime() + s * 1000);

/** @type {WeakMap<any[], number[]>} */
const _alongCache = new WeakMap();
/** Секунди від першої зупинки маршруту до кожної наступної, орієнтовно. */
function _along(stops, route) {
  let sec = _alongCache.get(route);
  if (!sec) {
    const seq = route[3];
    sec = [0];
    for (let i = 1; i < seq.length; i++) {
      sec.push(sec[i - 1] + _dist(stops[seq[i - 1]], stops[seq[i]]) * ROAD_K / RIDE_MPS + DWELL_S);
    }
    _alongCache.set(route, sec);
  }
  return sec;
}

const _hoursOf = (data, route) => data.hours?.[route.slice(0, 3).join('|')];

/** @type {WeakMap<object, Map<string, number[][]>>} */
const _depsCache = new WeakMap();
/**
 * Відправлення рейсів з першої зупинки маршруту, хвилини від півночі: [будні, вихідні?].
 * data.deps["вид|номер|кінцева"] — перше значення як є, далі різниці (scripts/ground-intervals.py).
 * @returns {number[][]|null}
 */
function _depsOf(data, route) {
  const enc = data.deps?.[route.slice(0, 3).join('|')];
  if (!enc) return null;
  let cache = _depsCache.get(data.deps);
  if (!cache) _depsCache.set(data.deps, cache = new Map());
  const key = route.slice(0, 3).join('|');
  let out = cache.get(key);
  if (!out) {
    out = enc.map(list => { let t = 0; return list.map(d => (t += d)); });
    cache.set(key, out);
  }
  return out;
}

/**
 * Поїздка від i-ї зупинки маршруту до j-ї, с. Нічний автобус їде порожніми вулицями й зупиняється
 * на вимогу, удвічі швидше за денну оцінку, — тож за розкладом.
 */
function _rideS(data, route, i, j) {
  const along = _along(data.stops, route);
  const h = _isNight(route[1]) && _hoursOf(data, route);
  return (along[j] - along[i]) * (h ? h[0] * 60 / along[along.length - 1] : 1);
}

/**
 * @typedef {{ min:number, avg:number, max:number, iv:number|null, known:boolean, dep?:Date,
 *   first?:Date, gone?:Date|null, last?:Date|null, pause?:boolean }} Wait
 *   min, avg, max — секунди очікування; iv — інтервал, хв (null — немає); known — розклад є;
 *   dep — на першій зупинці маршруту: відправлення рейсу за розкладом (очікування точне);
 *   first — маршрут ще (вже) не їздить, це його перший рейс, а gone — останній, що пішов щойно;
 *   last — останній рейс, якщо він скоро. pause — довга перерва вдень (маршрут лише в години
 *   пік): first — перший після неї, last — останній перед нею.
 */

/**
 * Очікування маршруту на його i-й зупинці, якщо прийти на неї в момент at.
 * data.hours["вид|номер|кінцева"] = [рейс, будні, вихідні]: рейс — хвилини від першої зупинки до
 * останньої; будні, вихідні — пари [перший, останній] рейс із першої зупинки, хвилини від
 * півночі (00:21 — 1461). Вихідних немає — як у будні, [] — цими днями не їздить.
 * @param {{ stops:any[], intervals?:any, hours?:any }} data
 * @param {any[]} route — елемент data.routes
 * @param {number} i
 * @param {Date} at
 * @returns {Wait|null} null — найближчими днями не їздить
 */
export function rideWait(data, route, i, at) {
  const [kind, ref] = route;
  const h = _hoursOf(data, route);
  const along = _along(data.stops, route);
  const off = h ? h[0] * along[i] / (along[along.length - 1] || 1) : 0;
  // Котра година на першій зупинці, коли звідти виїздить рейс, що буде тут у момент at
  const cur = at.getHours() * 60 + at.getMinutes() + at.getSeconds() / 60 - off;
  const when = m => _plus(at, (m - cur) * 60);
  const iv = routeInterval(data, kind, ref, at);
  const known = !!h;
  const deps = i === 0 && known ? _depsOf(data, route) : null;
  let gone = null;
  for (let d = -1; d <= 3; d++) {   // від учора (рейси після півночі) до понеділка після п'ятниці
    const day = (at.getDay() + d + 7) % 7;
    const spans = !h ? (_isNight(ref) ? NO_HOURS_NIGHT : NO_HOURS) : (day === 0 || day === 6) && h[2] || h[1];
    for (let k = 0; k < spans.length; k += 2) {
      const from = spans[k] + d * 1440, till = spans[k + 1] + d * 1440;
      if (till < cur) { gone = till; continue; }
      if (from > cur - 0.05) {
        // Час першого рейсу відомий, без розкладу — лише припущений
        const s = Math.max(0, from - cur) * 60;
        // Інтервал — той, що буде з першого рейсу, а не нічний чи обідній
        return { min: s, avg: s + (known ? 0 : WAIT_AVG_S), max: s + (known ? 0 : WAIT_MAX_S),
          iv: routeInterval(data, kind, ref, when(from)) ?? iv, known,
          first: when(from), gone: known && !k && gone != null && cur - gone <= GONE_MIN ? when(gone) : null, pause: k > 0 };
      }
      const left = (till - cur) * 60;
      const last = known && left <= LAST_SOON_MIN * 60 ? when(till) : null;
      // На першій зупинці маршруту відомо, коли відправиться кожен рейс
      const day1 = deps && ((day === 0 || day === 6) && deps[1] || deps[0]);
      const t = day1?.map(x => x + d * 1440).find(x => x >= cur - 0.05);
      if (t != null && t <= till) {
        const s = Math.max(0, t - cur) * 60;
        return { min: s, avg: s, max: s, iv, known, dep: when(t), last, pause: k + 2 < spans.length };
      }
      return { min: 0, avg: Math.min(iv ? iv * 30 : WAIT_AVG_S, left), max: Math.min(iv ? iv * 60 : WAIT_MAX_S, left), iv, known,
        last, pause: k + 2 < spans.length };
    }
  }
  return null;
}

/** @typedef {(slug:string, exit:string, m:number) => ({ num:string, m:number } | null)} OpenExit */
/** @typedef {{ kind:string, ref:string, to:string, iv:number|null }} RideRef */
/** @typedef {{ kind:string, ref:string, to:string, board:number, alight?:number, stops:number, s:number, wait:Wait,
 *   group?:RideRef[] }} Ride — group: кілька маршрутів від тієї самої зупинки до тієї самої, частіші перші */
/** @typedef {{ slug:string, exit:string, walkM:number, start:number, s:number, lo:number, hi:number, ride?:Ride }} GroundOption */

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

/** Поїздка різними маршрутами між тими самими зупинками — одна, якщо різниця не більша (с). */
const SAME_RIDE_S = 180;
/** Те саме для пішки від метро до зупинки (м): зупинки-двійники по різні боки перехрестя. */
const SAME_WALK_M = 50;

/**
 * Маршрути, що їдуть від тієї самої зупинки до тієї самої (і від того самого виходу метро), —
 * один варіант: сідаємо на той, що приїде першим (Linka 2026-12-26: «давай вказувати всі
 * варіанти, бо ми не знаємо, що приїде першим. інтервали впливають на те, в якому порядку
 * розташовано транспорт»). Разом вони ходять частіше: 1/інтервал додаються. Маршрут без
 * розкладу рахуємо як «до WAIT_MAX_S», як і окремо. Лише ті, що їздять зараз (без first) і
 * без точного відправлення (dep): з першої зупинки маршруту відомо, котрий піде раніше.
 * @param {GroundOption[]} opts
 * @returns {GroundOption[]}
 */
function _groupRides(opts) {
  /** @type {Map<string, GroundOption[]>} */
  const byStops = new Map();
  for (const o of opts) {
    // З точним відправленням (перша зупинка) відомо, котрий піде першим, — окремо
    if (!o.ride || o.ride.wait.first || o.ride.wait.dep) continue;
    const k = `${o.slug}|${o.exit}|${o.ride.board}|${o.ride.alight ?? ''}`;
    if (!byStops.has(k)) byStops.set(k, []);
    byStops.get(k)?.push(o);
  }
  /** @type {Map<GroundOption, GroundOption|null>} член групи → об'єднаний варіант (у першого) або null */
  const swap = new Map();
  for (const list of byStops.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.s - b.s);
    const lead = list[0];
    const same = list.filter(o => o.ride && lead.ride && o.ride.s - lead.ride.s <= SAME_RIDE_S && Math.abs(o.walkM - lead.walkM) <= SAME_WALK_M);
    if (same.length < 2) continue;
    const rides = /** @type {Ride[]} */ (same.map(o => o.ride));
    const ivOf = r => r.wait.iv ?? WAIT_MAX_S / 60;
    const iv = 1 / rides.reduce((sum, r) => sum + 1 / ivOf(r), 0);
    const lasts = rides.map(r => r.wait.last);
    /** @type {Wait} */
    const wait = {
      min: 0,
      avg: Math.min(iv * 30, ...rides.map(r => r.wait.avg)),
      max: Math.min(iv * 60, ...rides.map(r => r.wait.max)),
      // Спільний інтервал — лише з розкладу, не з припущення
      iv: rides.every(r => r.wait.iv) ? Math.max(1, Math.round(iv)) : null,
      known: rides.every(r => r.wait.known),
      last: lasts.every(Boolean) ? new Date(Math.max(...lasts.map(Number))) : null,
      pause: rides.every(r => r.wait.pause),
    };
    const rideS = Math.max(...rides.map(r => r.s));
    const walkS = lead.walkM / WALK_MPS;
    // Частіші перші, без розкладу — в кінці; однакові — котрий швидше
    const group = [...rides].sort((a, b) => (a.wait.iv ?? 1e9) - (b.wait.iv ?? 1e9))
      .map(r => ({ kind: r.kind, ref: r.ref, to: r.to, iv: r.wait.iv }));
    swap.set(lead, {
      ...lead, s: walkS + wait.avg + rideS, lo: walkS + Math.min(...rides.map(r => r.s)), hi: walkS + wait.max + rideS,
      ride: { .../** @type {Ride} */ (lead.ride), s: rideS, wait, group },
    });
    for (const o of same.slice(1)) swap.set(o, null);
  }
  return opts.flatMap(o => {
    const v = swap.get(o);
    return v === undefined ? [o] : v ? [v] : [];
  });
}

/** Найшвидший варіант на кожен ключ (станція + маршрут), за часом прибуття. */
function _bestOptions() {
  /** @type {Map<string, GroundOption>} */
  const best = new Map();
  const end = o => o.start + o.s;
  return {
    keep(key, opt) { const old = best.get(key); if (!old || end(old) > end(opt)) best.set(key, opt); },
    sorted: () => _groupRides([...best.values()]).sort((a, b) => end(a) - end(b)),
  };
}

/**
 * Варіанти дістатися зупинки dest від метро.
 * @param {{ stops:any[], routes:any[] }} data
 * @param {number} dest — індекс зупинки
 * @param {{ isOpen?: (slug:string) => boolean, openExit?: OpenExit, now?: Date,
 *   leave?: (slug:string, exit:string) => number|null }} [opts]
 *   isOpen — станція працює; openExit — заміна закритого виходу відкритим (null — виходу нема);
 *   leave — за скільки секунд від now людина вийде з цієї станції на вулицю (null — не доїхати)
 * @returns {GroundOption[]} start — leave() цієї станції, s — далі: пішки + очікування + поїздка.
 *   Відсортовано за часом прибуття.
 */
export function groundOptions(data, dest, { isOpen = _always, openExit = _sameExit, now = new Date(), leave = () => 0 } = {}) {
  const stops = data?.stops;
  if (!stops?.[dest]) return [];
  const best = _bestOptions();

  // Пішки від метро, якщо зупинка близько
  for (const [slug, exit, m] of _openNear(stops[dest], isOpen, openExit)) {
    if (m > WALK_ONLY_MAX_M) continue;
    const start = leave(slug, exit);
    if (start == null) continue;
    const s = m / WALK_MPS;
    best.keep(`${slug}|walk`, { slug, exit, walkM: m, start, s, lo: s, hi: s });
  }

  for (const route of data.routes || []) {
    const [kind, ref, to, seq, nears] = route;
    const j = seq.indexOf(dest);
    if (j < 1) continue;
    // Поїздка від кожної попередньої зупинки
    for (let i = j - 1; i >= 0; i--) {
      const rideS = _rideS(data, route, i, j);
      for (const [slug, exit, m] of _openNear(_side(stops, seq, nears, i), isOpen, openExit)) {
        if (m > BOARD_MAX_M) continue;
        const start = leave(slug, exit);
        if (start == null) continue;
        const walkS = m / WALK_MPS;
        const wait = rideWait(data, route, i, _plus(now, start + walkS));
        if (!wait) continue;
        best.keep(`${slug}|${kind}|${ref}`, {
          slug, exit, walkM: m, start,
          s: walkS + wait.avg + rideS, lo: walkS + wait.min + rideS, hi: walkS + wait.max + rideS,
          ride: { kind, ref, to, board: seq[i], stops: j - i, s: rideS, wait },
        });
      }
    }
  }
  return best.sorted();
}

/**
 * Зворотний напрямок: варіанти дістатися від зупинки origin до метро
 * (Linka, 2026-12-18: «від зупинки до ближчої станції метро або конкретної»).
 * Сідаємо на origin, виходимо на будь-якій пізнішій зупинці маршруту, від якої
 * до виходу метро ≤ BOARD_MAX_M; або йдемо пішки, якщо метро близько.
 * @param {{ stops:any[], routes:any[] }} data
 * @param {number} origin — індекс зупинки
 * @param {{ isOpen?: (slug:string) => boolean, openExit?: OpenExit, now?: Date }} [opts]
 * @returns {GroundOption[]} Відсортовано за часом до входу в метро.
 */
export function groundOptionsFrom(data, origin, { isOpen = _always, openExit = _sameExit, now = new Date() } = {}) {
  const stops = data?.stops;
  if (!stops?.[origin]) return [];
  const best = _bestOptions();

  for (const [slug, exit, m] of _openNear(stops[origin], isOpen, openExit)) {
    if (m > WALK_ONLY_MAX_M) continue;
    const s = m / WALK_MPS;
    best.keep(`${slug}|walk`, { slug, exit, walkM: m, start: 0, s, lo: s, hi: s });
  }

  for (const route of data.routes || []) {
    const [kind, ref, to, seq, nears] = route;
    const j = seq.indexOf(origin);
    if (j < 0 || j === seq.length - 1) continue;
    const wait = rideWait(data, route, j, now);
    if (!wait) continue;
    for (let i = j + 1; i < seq.length; i++) {
      const rideS = _rideS(data, route, j, i);
      for (const [slug, exit, m] of _openNear(_side(stops, seq, nears, i), isOpen, openExit)) {
        if (m > BOARD_MAX_M) continue;
        const walkS = m / WALK_MPS;
        best.keep(`${slug}|${kind}|${ref}`, {
          slug, exit, walkM: m, start: 0,
          s: wait.avg + rideS + walkS, lo: wait.min + rideS + walkS, hi: wait.max + rideS + walkS,
          ride: { kind, ref, to, board: origin, alight: seq[i], stops: i - j, s: rideS, wait },
        });
      }
    }
  }
  return best.sorted();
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
 * @typedef {{ x:string, exitX:string, walkX:number, y:string, exitY:string, walkY:number, s:number,
 *   route:any[], i:number, ride:Omit<Ride, 'wait'> }} Bridge — s: пішки й поїздка, без очікування
 */

/**
 * Об'їзд наземним транспортом між двома станціями метро — коли метро між ними
 * не їде (розрив руху, тривога). Одним маршрутом: сідаємо біля станції x
 * (≤ BOARD_MAX_M від виходу), виходимо біля станції y (≤ BOARD_MAX_M).
 * @param {{ stops:any[], routes:any[] }} data
 * @param {{ openExit?: OpenExit }} [opts]
 * @returns {Map<string, Bridge[]>} ключ 'x|y' — усі маршрути між цими станціями, найшвидші перші
 */
export function groundBridges(data, { openExit = _sameExit } = {}) {
  const stops = data?.stops;
  /** @type {Map<string, Bridge[]>} */
  const out = new Map();
  if (!stops) return out;
  for (const route of data.routes || []) {
    const [kind, ref, to, seq, nears] = route;
    const near = seq.map((_, i) => _openNear(_side(stops, seq, nears, i), _always, openExit).filter(n => n[2] <= BOARD_MAX_M));
    /** @type {Map<string, Bridge>} найшвидша посадка й висадка цього маршруту на пару станцій */
    const mine = new Map();
    for (let i = 0; i < seq.length - 1; i++) {
      for (let j = i + 1; near[i].length && j < seq.length; j++) {
        const rideS = _rideS(data, route, i, j);
        for (const [y, exitY, mY] of near[j]) {
          for (const [x, exitX, mX] of near[i]) {
            const s = (mX + mY) / WALK_MPS + rideS;
            const key = `${x}|${y}`;
            const old = mine.get(key);
            if (x === y || old && old.s <= s) continue;
            mine.set(key, { x, exitX, walkX: mX, y, exitY, walkY: mY, s, route, i,
              ride: { kind, ref, to, board: seq[i], alight: seq[j], stops: j - i, s: rideS } });
          }
        }
      }
    }
    for (const [key, br] of mine) {
      if (!out.has(key)) out.set(key, []);
      out.get(key)?.push(br);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.s - b.s);
  return out;
}

/**
 * Об'їзд разом з очікуванням, якщо вийти зі станції x у момент at. null — маршрут не їздить.
 * @param {any} data
 * @param {Bridge} br
 * @param {Date} at
 */
export function bridgeAt(data, br, at) {
  const wait = rideWait(data, br.route, br.i, _plus(at, br.walkX / WALK_MPS));
  return wait && { ...br, s: br.s + wait.avg, lo: br.s + wait.min, hi: br.s + wait.max, ride: { ...br.ride, wait } };
}
