// ══ СКІЛЬКИ ЇХАТИ: від входу в метро на станції А до виходу на станції Б ══
//
// Звідки беремо час:
//  • У поїзді — розклад останнього поїзда (schedule.trains[кінцева].last зі
//    stations.json, шар 6 ГІС Києва). Останній поїзд іде всю лінію, тож різниця
//    його часу на двох станціях — це час у дорозі разом зі стоянками. Точність —
//    хвилина (так у даних).
//  • Очікування поїзда — інтервал на цю годину в бік потрібної кінцевої
//    (line_intervals): у середньому половина інтервалу, найдовше — весь.
//  • Вхід (від дверей вестибюля до поїзда) і вихід (від поїзда до вулиці) —
//    орієнтовно з глибини станції (Wikipedia, «List of Kyiv Metro stations»):
//    глибока — ескалатор, мілка й наземна — сходи. Замінюється замірами
//    (ACCESS_MEASURED), коли розробник їх перенесе сюди (див. коментар біля
//    таблиці: вона порожня навмисно, це не недороблена функція).
//  • Пересадки — орієнтовний час переходу (TRANSFER_WALK_S) + очікування поїзда.
//
// Без вибраного виходу додаємо ходу пероном (людина могла їхати не в тому
// вагоні); з виходом — радимо вагон і двері з даних картки, і ходи майже нема.

import { intervalAt } from './intervals.js';

/** Глибина станції, м (0 — наземна чи на мосту). */
export const DEPTH_M = {
  'R.Akademmistechko': 11, 'R.Zhytomyrska': 10, 'R.Sviatoshyn': 12, 'R.Nyvky': 12.5,
  'R.Beresteiska': 11, 'R.Shuliavska': 92, 'R.Politekhnychnyi_instytut': 55, 'R.Vokzalna': 42,
  'R.Universytet': 87, 'R.Teatralna': 70, 'R.Khreshchatyk': 60, 'R.Arsenalna': 105.5,
  'R.Dnipro': 0, 'R.Hidropark': 0, 'R.Livoberezhna': 0, 'R.Darnytsia': 0,
  'R.Chernihivska': 0, 'R.Lisova': 0,
  'B.Heroiv_Dnipra': 5, 'B.Minska': 8, 'B.Obolon': 6.5, 'B.Pochaina': 6,
  'B.Tarasa_Shevchenko': 7, 'B.Kontraktova_ploshcha': 8, 'B.Poshtova_ploshcha': 10,
  'B.Maidan_Nezalezhnosti': 60, 'B.Ploshcha_Ukrainskikh_heroiv': 72, 'B.Olimpiiska': 37,
  'B.Palats_Ukraina': 32, 'B.Lybidska': 22, 'B.Demiivska': 12, 'B.Holosiivska': 12,
  'B.Vasylkivska': 8, 'B.Vystavkovyi_tsentr': 8, 'B.Ipodrom': 12, 'B.Teremky': 12,
  'G.Syrets': 60, 'G.Dorohozhychi': 76, 'G.Lukianivska': 69, 'G.Zoloti_vorota': 96.5,
  'G.Palats_sportu': 72, 'G.Klovska': 40, 'G.Pecherska': 89, 'G.Zvirynetska': 66,
  'G.Vydubychi': 8, 'G.Slavutych': 7, 'G.Osokorky': 9, 'G.Pozniaky': 12,
  'G.Kharkivska': 8, 'G.Vyrlytsia': 8, 'G.Boryspilska': 8, 'G.Chervonyi_khutir': 8,
};

/** Глибше за це — ескалатор, мілкіше — сходи. */
const DEEP_FROM_M = 20;
/** Похилий ескалатор (30°) удвічі довший за глибину; люди стоять, ~0,9 м/с. */
const ESCALATOR_M_PER_DEPTH = 2;
const ESCALATOR_SPEED = 0.9;

/**
 * Заміри (секунди) — мають перевагу над оцінкою з глибини.
 * Ключ: 'slug' або 'slug|id вестибюля'. { in: від дверей до перону, out: від перону до вулиці }
 *
 * Таблиця НАВМИСНО порожня: вона чекає на заміри розробника. Не прибирати її
 * і не прибирати секундомір як «функцію, що нікуди не веде».
 *  • Секундомір (src/features/devmode/stopwatch.js) — функція лише для режиму
 *    розробника, звичайні користувачі його не бачать.
 *  • Його заміри й голоси «−1» зберігаються в підтвердженнях розробника
 *    (timeOverride у src/features/devmode/timeConfirm.js) і уточнюють час
 *    тільки в розробника.
 *  • Для всіх користувачів заміри переносять сюди вручну: розробник тисне в
 *    секундомірі «скопіювати всі» й передає текст, з нього записуємо in/out.
 *  • Поки запису для станції немає, діє оцінка за глибиною станції (DEPTH_M).
 * Id вестибюля — ключ exits_catalog станції в stations.json (напр. '214');
 * зараз за вестибюлем шукається лише вихід (out), вхід (in) — тільки за slug.
 * Приклад (числа умовні): 'G.Zoloti_vorota': { in: 160, out: 140 },
 *                         'B.Maidan_Nezalezhnosti|214': { out: 190 },
 * @type {Record<string, {in?:number, out?:number}>}
 */
const ACCESS_MEASURED = {};

/** Перехід між платформами пересадки, секунди (орієнтовно). Ключ 'звідки|куди'. */
const TRANSFER_WALK_S = {
  'R.Teatralna|G.Zoloti_vorota': 150,
  'G.Zoloti_vorota|R.Teatralna': 150,
  'R.Khreshchatyk|B.Maidan_Nezalezhnosti': 150,        // короткий перехід
  'B.Maidan_Nezalezhnosti|R.Khreshchatyk': 270,        // довгий перехід
  'G.Palats_sportu|B.Ploshcha_Ukrainskikh_heroiv': 120,
  'B.Ploshcha_Ukrainskikh_heroiv|G.Palats_sportu': 120,
};
const TRANSFER_WALK_DEFAULT_S = 180;

/** Хода від середини станції до виходу: м/с і запас на повороти переходу. */
const WALK_SPEED  = 1.3;
const WALK_DETOUR = 1.3;

const _hasCoords = e => Array.isArray(e?.coordinates) && e.coordinates.length === 2;

/** Відстань у метрах між [lng, lat] (для Києва досить рівнинного наближення). */
function _meters(a, b) {
  const dx = (a[0] - b[0]) * 111320 * Math.cos(b[1] * Math.PI / 180);
  const dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
}

/**
 * Секунди ходи від перону (середина між усіма виходами станції — там,
 * між вестибюлями, і лежить перон) до виходу num. Без num — середнє,
 * найкоротше й найдовше серед виходів. Вихід без координат — як інший
 * вихід того самого вестибюля.
 * @returns {{ s:number, lo:number, hi:number }}
 */
export function exitWalk(s, num = null) {
  const d = exitWalkMeters(s, num);
  const sec = m => Math.round(m / WALK_SPEED);
  return { s: sec(d.m), lo: sec(d.lo), hi: sec(d.hi) };
}

/** Центр станції — середина між усіма її виходами (без виходів-переходів). */
function _stationCenter(s) {
  const items = Object.values(s?.exits_catalog || {}).filter(v => v && !v.hidden);
  let pts = items.flatMap(v => (v.exit_numbers || []).filter(e => !e.transfer_to && _hasCoords(e)));
  if (!pts.length) pts = items.flatMap(v => (v.exit_numbers || []).filter(_hasCoords));
  if (!pts.length) return null;
  return { pts, c: [pts.reduce((a, e) => a + e.coordinates[0], 0) / pts.length,
                    pts.reduce((a, e) => a + e.coordinates[1], 0) / pts.length] };
}

/**
 * Метри ходи від перону до виходу num (з обходом WALK_DETOUR), як у exitWalk.
 * На станції з одним вестибюлем — 0: вестибюль над пероном.
 * @returns {{ m:number, lo:number, hi:number }}
 */
function exitWalkMeters(s, num = null) {
  const items = Object.values(s?.exits_catalog || {}).filter(v => v && !v.hidden);
  const pts = items.flatMap(v => (v.exit_numbers || []).filter(e => !e.transfer_to && _hasCoords(e)));
  if (pts.length < 2) return { m: 0, lo: 0, hi: 0 };
  const c = _stationCenter(s).c;
  const dist = e => _meters(e.coordinates, c) * WALK_DETOUR;
  if (num != null) {
    const home = items.find(v => (v.exit_numbers || []).some(e => String(e.num) === String(num)));
    const exact = home?.exit_numbers.find(e => String(e.num) === String(num));
    const e = _hasCoords(exact) ? exact : home?.exit_numbers.find(_hasCoords);
    if (e) { const v = dist(e); return { m: v, lo: v, hi: v }; }
  }
  const all = pts.map(dist);
  return { m: all.reduce((a, b) => a + b, 0) / all.length, lo: Math.min(...all), hi: Math.max(...all) };
}

/** Хода пероном до потрібних дверей, коли вихід не вибрано: від 0 до PLATFORM_WALK_MAX_S. */
const PLATFORM_WALK_MAX_S = 90;
/** З вибраним виходом людина вже в потрібному вагоні. */
const PLATFORM_WALK_EXIT_S = 15;

/** Секунди на вхід: двері, турнікет, сходи чи ескалатор, до поїзда. */
export function accessSeconds(slug, dir, vestibuleId = null) {
  const m = (vestibuleId != null && ACCESS_MEASURED[`${slug}|${vestibuleId}`]) || ACCESS_MEASURED[slug];
  if (m && Number.isFinite(m[dir])) return { s: m[dir], measured: true };
  const depth = DEPTH_M[slug] ?? 10;
  // Двері, каси, турнікети (на вході повільніші); хода підземним переходом
  // до виходу рахується окремо, з координат (exitWalk)
  const base  = dir === 'in' ? 50 : 30;
  if (depth < DEEP_FROM_M) return { s: base + (depth > 0 ? 15 : 0), measured: false };
  return { s: Math.round(base + depth * ESCALATOR_M_PER_DEPTH / ESCALATOR_SPEED), measured: false };
}

const _mins = hhmm => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Хвилини між двома часами розкладу, з переходом через північ. */
function _diff(a, b) {
  let d = b - a;
  if (d < -720) d += 1440;
  if (d > 720) d -= 1440;
  return d;
}

/** Кінцеві лінії — назви, як у line_intervals і schedule.trains. */
function lineTerminals(intervals, line) {
  const p = intervals?.[line]?.[0];
  return [...new Set([...Object.keys(p?.weekday || {}), ...Object.keys(p?.holiday || {})])];
}

/**
 * Перегін a → b (сусіди на одній лінії): { min, terminal } — хвилини в дорозі
 * і кінцева, в бік якої їдемо. null, якщо в розкладі нема даних.
 */
export function spanRide(stations, intervals, a, b) {
  const sa = stations[a], sb = stations[b];
  if (!sa || !sb || sa.line !== sb.line) return null;
  const ta = sa.schedule?.trains || {}, tb = sb.schedule?.trains || {};
  const terms = lineTerminals(intervals, sa.line);
  let back = null;
  for (const t of Object.keys(ta)) {
    if (!tb[t]) continue;
    const x = _mins(ta[t].last), y = _mins(tb[t].last);
    if (x == null || y == null) continue;
    const d = _diff(x, y);
    if (d > 0) return { min: d, terminal: t };
    if (d < 0) back = { min: -d, from: t };
  }
  // Кінцева станція не має розкладу «в свій бік» — беремо зворотний напрямок
  if (back) {
    const other = terms.find(t => t !== back.from) || sb.name;
    return { min: back.min, terminal: other };
  }
  return null;
}

/** Розриви руху (service_breaks) як множина 'a|b'. */
const _breakSet = breaks => new Set((breaks || []).map(b => [...(b.between || [])].sort().join('|')));

/** Пересадки: slug → [slug на іншій лінії]. */
function transfersOf(s) {
  const out = new Set();
  for (const item of Object.values(s?.exits_catalog || {})) {
    if (item?.transfer_to) out.add(item.transfer_to);
    for (const e of item?.exit_numbers || []) if (e.transfer_to) out.add(e.transfer_to);
  }
  return [...out];
}

/** Сусіди на лінії (з напрямків картки). */
export function lineNeighbours(s) {
  return [...new Set((s?.directions || []).map(d => d.from_slug).filter(Boolean))];
}

const _avgWait = (intervals, line, terminal, now) => {
  const iv = intervalAt(intervals?.[line], terminal, now);
  return iv ? (iv[0] + iv[1]) / 4 : 120;
};

/**
 * Найшвидший шлях за схемою (Дейкстра): масив slug від from до to,
 * або { blocked: note }, якщо дорогу перекриває розрив руху.
 */
export function findPath(stations, intervals, breaks, from, to, now = new Date()) {
  const brk = _breakSet(breaks);
  const cost = new Map([[from, 0]]);
  const prev = new Map();
  const done = new Set();
  let blockedNote = null;
  for (;;) {
    let cur = null;
    for (const [s, c] of cost) if (!done.has(s) && (cur == null || c < cost.get(cur))) cur = s;
    if (cur == null) break;
    if (cur === to) break;
    done.add(cur);
    const st = stations[cur];
    const edges = [];
    for (const n of lineNeighbours(st)) {
      if (brk.has([cur, n].sort().join('|'))) {
        blockedNote ??= (breaks || []).find(b => [...(b.between || [])].sort().join('|') === [cur, n].sort().join('|'))?.note;
        continue;
      }
      const r = spanRide(stations, intervals, cur, n);
      if (r) edges.push([n, r.min * 60]);
    }
    for (const n of transfersOf(st)) {
      const ns = stations[n];
      if (!ns) continue;
      const waitS = Math.max(...lineTerminals(intervals, ns.line).map(t => _avgWait(intervals, ns.line, t, now)), 60);
      edges.push([n, (TRANSFER_WALK_S[`${cur}|${n}`] ?? TRANSFER_WALK_DEFAULT_S) + waitS]);
    }
    for (const [n, c] of edges) {
      const nc = cost.get(cur) + c;
      if (!cost.has(n) || nc < cost.get(n)) { cost.set(n, nc); prev.set(n, cur); }
    }
  }
  if (!cost.has(to)) return { blocked: blockedNote || 'Між цими станціями зараз не доїхати' };
  const path = [to];
  while (path[0] !== from) path.unshift(prev.get(path[0]));
  return path;
}

/** Вагон і двері біля виходу num на станції slug, якщо приїхати від prevSlug. */
export function exitPositions(stations, slug, num, prevSlug) {
  return vestibulePositions(stations, slug, exitVestibule(stations[slug], num), prevSlug);
}

/** Вагон і двері біля вестибюля vest (ключ exits_catalog), якщо приїхати від prevSlug. */
function vestibulePositions(stations, slug, vest, prevSlug) {
  const s = stations[slug];
  if (!s || vest == null || !prevSlug) return [];
  const dir = (s.directions || []).find(d => d.from_slug === prevSlug);
  const ex  = dir?.exits?.find(e => String(e.id) === String(vest));
  return (ex?.positions || []).filter(p => !p.closed && p.wagon).map(p => ({
    wagon: p.wagon, doors: p.doors,
    ...(p.isLift ? { isLift: true } : {}), ...(p.isHoist ? { isHoist: true } : {}),
  }));
}

/**
 * Вагон і двері до кожного відкритого вестибюля станції slug (приїзд від prevSlug):
 * [{ nums: ['2','3'], labels: ['Васильківська площа'], positions }]. Вестибюлі з однаковими
 * місцями — разом. labels — підписи вестибюлів з exits_catalog (як у картці станції).
 * @param {(item:any, id:string) => boolean} [isClosed]
 * @returns {{ nums:string[], labels:string[], positions:{wagon:string,doors:string}[] }[]}
 */
export function exitGroups(stations, slug, prevSlug, isClosed = () => false) {
  /** @type {{ nums:string[], labels:string[], positions:{wagon:string,doors:string,isLift?:boolean,isHoist?:boolean}[], key:string }[]} */
  const out = [];
  for (const [id, item] of Object.entries(stations[slug]?.exits_catalog || {})) {
    if (!item || item.hidden || isClosed(item, id)) continue;
    const nums = (item.exit_numbers || []).filter(e => e.num && !e.transfer_to).map(e => String(e.num));
    if (!nums.length) continue;
    const positions = vestibulePositions(stations, slug, id, prevSlug);
    if (!positions.length) continue;
    const key = positions.map(p => `${p.wagon}:${p.doors}`).join('|');
    const label = String(item.label || '').trim();
    const same = out.find(g => g.key === key);
    if (same) {
      same.nums.push(...nums.filter(n => !same.nums.includes(n)));
      if (label && !same.labels.includes(label)) same.labels.push(label);
    } else out.push({ nums, labels: label ? [label] : [], positions, key });
  }
  const byNum = (a, b) => (parseInt(a, 10) - parseInt(b, 10)) || a.localeCompare(b, 'uk');
  // Порядок — як вестибюлі в даних (і в картці станції)
  return out.map(({ nums, labels, positions }) => ({ nums: nums.sort(byNum), labels, positions }));
}

/** Id вестибюля (ключ exits_catalog), куди веде вихід num. */
function exitVestibule(s, num) {
  for (const [id, item] of Object.entries(s?.exits_catalog || {})) {
    if ((item?.exit_numbers || []).some(e => String(e.num) === String(num))) return id;
  }
  return null;
}

/**
 * Номери виходів станції на вулицю (без закритих виходів і вестибюлів і самих переходів), за порядком.
 * @param {any} s
 * @param {(item:any, id:string) => boolean} [isClosed]
 */
export function streetExits(s, isClosed = () => false) {
  const nums = [];
  for (const [id, item] of Object.entries(s?.exits_catalog || {})) {
    if (!item || item.hidden || isClosed(item, id)) continue;
    for (const e of item.exit_numbers || []) {
      if (e.num && !e.transfer_to && !e.temporarily_closed && !nums.includes(String(e.num))) nums.push(String(e.num));
    }
  }
  return nums.sort((a, b) => (parseInt(a, 10) - parseInt(b, 10)) || a.localeCompare(b, 'uk'));
}

/**
 * @typedef {{ kind:'in'|'wait'|'ride'|'transfer'|'out', s:number, lo:number, hi:number,
 *   slug?:string, to?:string, line?:string, terminal?:string, spans?:number,
 *   interval?:number[]|null, measured?:boolean, positions?:{wagon:string,doors:string}[],
 *   confSlug?:string, confKey?:string, corrected?:boolean }} Step
 * @typedef {{ steps:Step[], notes:string[], total:{s:number, lo:number, hi:number}, path:string[] }} Trip
 */

/**
 * Поїздка від входу на from до виходу на to (необов'язково — через вихід exitNum).
 * after — секунди від now до входу на from (спершу їдемо туди наземним транспортом).
 * @returns {Trip | { blocked:string } | null}
 */
export function planTrip(stations, intervals, breaks, from, to, { exitNum = null, now = new Date(), override = null, after = 0 } = {}) {
  if (!stations[from] || !stations[to] || from === to) return null;
  const path = findPath(stations, intervals, breaks, from, to, now);
  if (!Array.isArray(path)) return path;

  /** @type {Step[]} */
  const steps = [];
  /** @type {string[]} */
  const notes = [];
  let t = after;
  const at = () => new Date(now.getTime() + t * 1000);
  /** Уточнений розробником час кроку (секунди) замість оцінки. */
  const fix = step => {
    const conf = stepConfirmKey(step, exitNum);
    if (conf) Object.assign(step, conf);
    const v = conf && override ? override(conf.confSlug, conf.confKey) : null;
    if (Number.isFinite(v)) Object.assign(step, { s: v, lo: v, hi: v, corrected: true });
    return step;
  };
  const push = step => { steps.push(fix(step)); t += step.s; };

  const inS  = accessSeconds(from, 'in');
  const inW  = inS.measured ? { s: 0, lo: 0, hi: 0 } : exitWalk(stations[from]);
  push({ kind: 'in', slug: from, s: inS.s + inW.s, lo: inS.s + inW.lo, hi: inS.s + inW.hi, measured: inS.measured });

  let i = 0, rode = false;
  while (i < path.length - 1) {
    const a = path[i], b = path[i + 1];
    if (stations[a].line !== stations[b].line) {
      const w = TRANSFER_WALK_S[`${a}|${b}`] ?? TRANSFER_WALK_DEFAULT_S;
      const vest = Object.entries(stations[a].exits_catalog || {}).find(([, v]) => v?.transfer_to === b)?.[0];
      const positions = vestibulePositions(stations, a, vest, path[i - 1]);
      push({ kind: 'transfer', slug: a, to: b, s: w, lo: w, hi: w, positions });
      i++;
      continue;
    }
    // Відрізок однією лінією, без пересадок
    let j = i, min = 0, terminal = null;
    while (j < path.length - 1 && stations[path[j]].line === stations[path[j + 1]].line) {
      const r = spanRide(stations, intervals, path[j], path[j + 1]);
      min += r?.min ?? 2;
      terminal ??= r?.terminal ?? null;
      j++;
    }
    const line = stations[a].line;
    let note = terminal ? trainHoursNote(stations[a], terminal, at(), now, rode ? 0 : LAST_TRAIN_WARN_MIN) : null;
    // Linka: перший поїзд зі станції пересадки — нуль користі; пишемо лише про станцію посадки
    if (note && rode) note = note.split('\n').filter(l => !l.startsWith('Перший поїзд')).join('\n') || null;
    if (note) notes.push(note);
    rode = true;
    const iv = terminal ? intervalAt(intervals?.[line], terminal, at()) : null;
    const lo = 0, hi = iv ? iv[1] : 240;
    const avg = iv ? (iv[0] + iv[1]) / 4 : 120;
    push({ kind: 'wait', slug: a, line, terminal, s: avg, lo, hi, interval: iv });
    push({ kind: 'ride', slug: a, to: path[j], line, terminal, spans: j - i, s: min * 60, lo: min * 60, hi: min * 60 });
    i = j;
  }

  const prevSlug  = path[path.length - 2];
  const vest      = exitNum != null ? exitVestibule(stations[to], exitNum) : null;
  const positions = exitNum != null ? exitPositions(stations, to, exitNum, prevSlug) : [];
  const outS      = accessSeconds(to, 'out', vest);
  const plat      = exitNum != null
    ? { s: PLATFORM_WALK_EXIT_S, lo: 0, hi: PLATFORM_WALK_EXIT_S * 2 }
    : { s: PLATFORM_WALK_MAX_S / 2, lo: 0, hi: PLATFORM_WALK_MAX_S };
  const toExit    = outS.measured ? { s: 0, lo: 0, hi: 0 } : exitWalk(stations[to], exitNum);
  const walk      = { s: plat.s + toExit.s, lo: plat.lo + toExit.lo, hi: plat.hi + toExit.hi };
  push({ kind: 'out', slug: to, s: outS.s + walk.s, lo: outS.s + walk.lo, hi: outS.s + walk.hi,
         measured: outS.measured, positions });

  const sum = k => steps.reduce((acc, st) => acc + st[k], 0);
  return { steps, path, notes: onlyFirstGone(notes), total: { s: sum('s'), lo: sum('lo'), hi: sum('hi') } };
}

/** Метри від дверей вестибюля до ескалатора чи сходів: каси, турнікети. */
const HALL_M = 30;
/** Від низу ескалатора до вагона на вході. */
const PLATFORM_IN_M = 20;
/** Пероном до ескалатора на виході: з вибраним виходом людина вже в потрібному вагоні. */
const PLATFORM_OUT_EXIT_M = PLATFORM_WALK_EXIT_S * WALK_SPEED;
const PLATFORM_OUT_ANY_M  = PLATFORM_WALK_MAX_S / 2 * WALK_SPEED;

/** Ескалатор чи сходи станції: { escalator, stairs } у метрах. */
function _vertical(slug) {
  const depth = DEPTH_M[slug] ?? 10;
  const len = depth * ESCALATOR_M_PER_DEPTH;
  return depth < DEEP_FROM_M ? { escalator: 0, stairs: len } : { escalator: len, stairs: 0 };
}

/**
 * Відстані маршруту в метрах: поїздом (по прямій між центрами станцій),
 * пішки (вестибюлі, сходи, перони, переходи, хода до виходу) і ескалаторами.
 * down/up — на скільки метрів спускаємось і піднімаємось (глибини DEPTH_M; перехід — різниця глибин).
 * @returns {{ rail:number, walk:number, escalator:number, down:number, up:number }}
 */
export function tripDistances(stations, trip, exitNum = null) {
  const path = trip?.path || [];
  if (path.length < 1) return { rail: 0, walk: 0, escalator: 0, down: 0, up: 0 };
  const depth = slug => DEPTH_M[slug] ?? 10;
  let rail = 0, down = depth(path[0]), up = depth(path[path.length - 1]);
  for (let i = 0; i < path.length - 1; i++) {
    const a = stations[path[i]], b = stations[path[i + 1]];
    if (a.line !== b.line) {
      const diff = depth(path[i + 1]) - depth(path[i]);
      if (diff > 0) down += diff; else up -= diff;
      continue;
    }
    const ca = _stationCenter(a), cb = _stationCenter(b);
    if (ca && cb) rail += _meters(ca.c, cb.c);
  }
  const from = path[0], to = path[path.length - 1];
  const vin = _vertical(from), vout = _vertical(to);
  let walk = HALL_M + exitWalkMeters(stations[from]).m + vin.stairs + PLATFORM_IN_M;
  walk += (exitNum != null ? PLATFORM_OUT_EXIT_M : PLATFORM_OUT_ANY_M) + vout.stairs + HALL_M
        + exitWalkMeters(stations[to], exitNum).m;
  for (const st of trip.steps || []) if (st.kind === 'transfer') walk += st.s * WALK_SPEED;
  return { rail, walk, escalator: vin.escalator + vout.escalator, down, up };
}

/** Сума відстаней кількох відрізків маршруту (з «через»). */
export function sumDistances(list) {
  return list.reduce((acc, d) => ({
    rail: acc.rail + d.rail, walk: acc.walk + d.walk, escalator: acc.escalator + d.escalator,
    down: acc.down + (d.down || 0), up: acc.up + (d.up || 0),
  }), { rail: 0, walk: 0, escalator: 0, down: 0, up: 0 });
}

/** «5300 м»: поїздом округлюємо до 100 м, решту до 10 м. */
function fmtMeters(m, step = 10) {
  return `${Math.round(m / step) * step} м`;
}

/**
 * Рядки відстаней, як написала Linka: «5300 м на метро», «480 м пішки»,
 * «140 м на ескалаторі» (без ескалатора — без останнього рядка, без поїзда — без першого).
 * @returns {string[]}
 */
export function distanceLines(d) {
  // Лише перехід між сусідніми станціями (Театральна → Золоті ворота) — поїздом 0 м, рядка немає
  const lines = d.rail >= 50 ? [`${fmtMeters(d.rail, 100)} на метро`] : [];
  lines.push(`${fmtMeters(d.walk)} пішки`);
  if (d.escalator > 0) lines.push(`${fmtMeters(d.escalator)} на ескалаторі`);
  // Глибина (Linka, варіант 1): «27 м вниз, 97 м вгору»; нуль не пишемо (наземні станції)
  const down = Math.round(d.down || 0), up = Math.round(d.up || 0);
  const vert = [down > 0 ? `${down} м вниз` : '', up > 0 ? `${up} м вгору` : ''].filter(Boolean);
  if (vert.length) lines.push(vert.join(', '));
  return lines;
}

/**
 * Де зберігати підтвердження часу кроку (режим розробника): станція і ключ.
 * Очікування поїзда — випадкове, його не підтверджують.
 * @returns {{confSlug:string, confKey:string} | null}
 */
export function stepConfirmKey(step, exitNum = null) {
  switch (step.kind) {
    case 'in':       return { confSlug: step.slug, confKey: 'time:in' };
    case 'out':      return { confSlug: step.slug, confKey: exitNum != null ? `time:out:${exitNum}` : 'time:out' };
    case 'transfer': return { confSlug: step.slug, confKey: `time:transfer:${step.to}` };
    case 'ride':     return { confSlug: step.slug, confKey: `time:ride:${step.to}` };
    default:         return null;
  }
}

/** «05:33» → хвилини доби; до 03:00 — після опівночі (24:xx). */
const _dayMin = hhmm => {
  const m = _mins(hhmm);
  return m == null ? null : (m < 180 ? m + 1440 : m);
};

/**
 * Поїзди в бік terminal на станції s зараз не ходять — коли буде перший
 * чи коли пішов останній. Інакше null.
 */
export function trainHoursNote(s, terminal, now, realNow = now, warnWithin = 0) {
  const tr = s?.schedule?.trains?.[terminal];
  const first = _dayMin(tr?.first), last = _dayMin(tr?.last);
  if (first == null || last == null) return null;
  const dayMin = d => { const h = d.getHours(); return (h < 3 ? h + 24 : h) * 60 + d.getMinutes(); };
  const cur = dayMin(now), real = dayMin(realNow);
  const leftNote = left => `Останній поїзд від станції ${s.name} о ${tr.last}${left > 0 ? ` (за ${minutesWords(left)})` : ''}`;
  // Станція посадки (Linka): попереджаємо за warnWithin хв до останнього, навіть якщо встигаємо
  if (warnWithin && real >= first && real <= last && last - real <= warnWithin) return leftNote(last - real);
  if (cur >= first && cur <= last) return null;
  const goneNote  = `Останній поїзд від станції ${s.name} пішов о ${tr.last}`;
  // Linka: за warnWithin хв до першого поїзда — теж відлік «(за 12 хвилин)»
  const toFirst = real < first ? first - real : -1;
  const firstNote = `Перший поїзд від станції ${s.name} о ${tr.first}${warnWithin && toFirst > 0 && toFirst <= warnWithin ? ` (за ${minutesWords(toFirst)})` : ''}`;
  // Скільки хвилин тому пішов останній (зранку до першого — від учорашнього); −1 — ще не пішов
  const sinceLast = real > last ? real - last : real < first ? real + 1440 - last : -1;
  if (sinceLast < 0) {
    // Дійдемо після останнього, але зараз він ще не пішов — «о 23:50 (за три хвилини)» (Linka)
    if (cur <= last) return firstNote;
    return leftNote(last - real);
  }
  // Linka: перші 30 хв — лише «пішов», наступну годину — обидва, далі — лише перший
  if (sinceLast <= 30) return goneNote;
  if (sinceLast <= 90) return `${goneNote}\n${firstNote}`;
  return firstNote;
}

/** За скільки хвилин до останнього поїзда попереджати на станції посадки (Linka). */
const LAST_TRAIN_WARN_MIN = 30;

/**
 * Секунди до першого поїзда зі станції посадки, якщо поїздка починається в момент start,
 * а поїзди звідти вже (чи ще) не ходять. 0 — ходять або розкладу немає.
 * @param {Record<string, any>} stations
 * @param {Trip} trip
 * @param {Date} start — вхід на станцію посадки
 */
export function untilFirstTrain(stations, trip, start) {
  const i = trip.steps.findIndex(st => st.kind === 'wait');
  if (i < 0) return 0;   // лише перехід між станціями
  const tr = stations[trip.steps[i].slug || '']?.schedule?.trains?.[trip.steps[i].terminal || ''];
  const first = _dayMin(tr?.first), last = _dayMin(tr?.last);
  if (first == null || last == null) return 0;
  const at = new Date(start.getTime() + trip.steps.slice(0, i).reduce((n, st) => n + st.s, 0) * 1000);
  const h = at.getHours();
  const cur = (h < 3 ? h + 24 : h) * 60 + at.getMinutes();
  if (cur >= first && cur <= last) return 0;
  return ((cur < first ? first : first + 1440) - cur) * 60;
}

const _UNITS = ['', 'одну', 'дві', 'три', 'чотири', "п'ять", 'шість', 'сім', 'вісім', "дев'ять",
  'десять'];

/** «три хвилини», «одну хвилину», від 11 — цифрами: «25 хвилин» (Linka; знахідний відмінок, для «за …»). */
export function minutesWords(n) {
  const words = n <= 10 ? _UNITS[n] : String(n);
  const d = n % 10, dd = n % 100;
  const noun = d === 1 && dd !== 11 ? 'хвилину' : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? 'хвилини' : 'хвилин';
  return `${words} ${noun}`;
}

/**
 * Якщо поїзд уже пішов, про наступні поїзди маршруту, що теж пішли, не пишемо —
 * лишаємо тільки перший «пішов» (Linka: про другий — лише якщо він ще не пішов).
 * @param {string[]} notes
 */
export function onlyFirstGone(notes) {
  let gone = false;
  return notes.filter(n => {
    if (!/ пішов о /.test(n)) return true;
    if (gone) return false;
    gone = true;
    return true;
  });
}

/** Хвилини для людини: «<1», «3», «24». */
export function fmtMin(sec) {
  if (sec < 45) return '<1';
  return String(Math.max(1, Math.round(sec / 60)));
}
