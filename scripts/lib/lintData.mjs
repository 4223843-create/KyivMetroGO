// Суворіша перевірка даних для CI (npm run validate:data) — понад validateStationsData,
// яку застосунок застосовує до кожного завантаженого stations.json. Тут те, що
// не ламає застосунок, але дає неправду людям: переставлені координати, вагон 7,
// двері 5, «1–2» через тире, повтори номерів, биті посилання ground-stops.json.
// Застосунок цих правил не застосовує: дрібна помилка не має відкидати всі дані.

import { isExitOpen } from '../../src/domain/openExits.js';

const KYIV = { lon: [30.2, 31.0], lat: [50.2, 50.7] };
const WAGONS = 5;   // склади київського метро — 5 вагонів
const DOORS  = 4;   // дверей з боку платформи у вагоні
const ALLOWED_TAG = /^<br>$/;
const KINDS = new Set(['bus', 'trolley', 'tram', 'minibus']);
const ACCESS = new Set(['lift', 'hoist']);   // src/domain/exitAccess.js, src/sheets/stationEvents.js
// Ескалатори є, але лише з вулиці до зали, а від платформи всюди сходи
// (Дарниця, вихід 1) чи з переходу на вулицю (Виставковий центр, вихід 1)
const STAIRS_FROM_PLATFORM = new Set(['R.Darnytsia', 'B.Vystavkovyi_tsentr']);
const ESCALATOR_NOTES = new Set(['лише до платформи', 'лише з платформи']);   // у дужках під назвою станції
const MIN_INTERVALS = 50;            // менше маршрутів з інтервалами — розклад не зчитався
const MAX_INTERVAL_MIN = 600;
const MIN_HOURS = 200;               // менше напрямків з годинами роботи — розклад не зчитався
const DAY_START_MIN = 180;           // рейси до 03:00 — ще попереднього дня
const MAX_RIDE_MIN = 240;

const inKyiv = c => Array.isArray(c) && c.length === 2 && c.every(Number.isFinite)
  && c[0] >= KYIV.lon[0] && c[0] <= KYIV.lon[1] && c[1] >= KYIV.lat[0] && c[1] <= KYIV.lat[1];
const swapped = c => Array.isArray(c) && c.length === 2 && inKyiv([c[1], c[0]]);

/** Номери вагонів/дверей зі значення «2», «1-2», «3, 4». */
const numsOf = v => String(v ?? '').split(/[,-]/).map(x => Number(x.trim()));

/** Хвилини доби метро: час до 03:00 — це ще попередній день («00:06» після «23:50»). */
const metroMin = t => {
  const [h, m] = String(t).split(':').map(Number);
  return (h < 3 ? h + 24 : h) * 60 + m;
};

/**
 * version — рік, місяць і лічильник («20261278» — 78-ма версія за грудень 2026), а не дата; лічильник
 * може перейти за 99. Завелика версія заблокувала б усі наступні оновлення: застосунок бере лише
 * новіші дані. Тож межа — кінець наступного місяця (запас на різницю часових поясів).
 * @param {number} v
 * @param {Date} [now]
 */
export function isFutureVersion(v, now = new Date()) {
  const limit = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1));
  return v >= (limit.getUTCFullYear() * 100 + limit.getUTCMonth() + 1) * 100;
}

/** Кінцеві в розкладі й інтервалах — станції тієї ж лінії, однаково записані в обох місцях. */
function lintTerminals(data, stations, fail) {
  const onLine = new Map();   // лінія → назви малими літерами
  for (const s of stations) {
    if (!onLine.has(s.line)) onLine.set(s.line, new Set());
    onLine.get(s.line).add(String(s.name).toLowerCase());
  }
  const spelling = new Map();   // «лінія|назва малими» → як записано вперше
  const check = (line, name, where) => {
    const low = name.toLowerCase();
    if (!onLine.get(line)?.has(low)) { fail(`${where}: кінцевої «${name}» немає на лінії ${line}`); return; }
    const key = `${line}|${low}`;
    if (!spelling.has(key)) spelling.set(key, name);
    else if (spelling.get(key) !== name) fail(`${where}: «${name}» в іншому місці записано «${spelling.get(key)}»`);
  };
  for (const [line, periods] of Object.entries(data?.line_intervals || {})) {
    for (const p of periods || []) {
      for (const day of ['weekday', 'holiday']) {
        for (const t of Object.keys(p?.[day] || {})) check(line, t, `line_intervals.${line} ${p.from}–${p.to} ${day}`);
      }
    }
  }
  for (const s of stations) {
    for (const t of Object.keys(s.schedule?.trains || {})) check(s.line, t, `${s.slug} schedule.trains`);
  }
}

/**
 * @param {any} data — розібраний stations.json
 * @returns {string[]} помилки
 */
export function lintStationsData(data) {
  const errors = [];
  const fail = msg => errors.push(msg);
  if (typeof data?.version !== 'number') fail(`version має бути числом, а не ${JSON.stringify(data?.version)}`);
  else if (isFutureVersion(data.version)) fail(`version ${data.version} — з майбутнього, наступні оновлення не дійшли б до людей`);
  const stations = Array.isArray(data?.stations) ? data.stations : [];
  const slugs = new Set(stations.map(s => s?.slug));
  lintTerminals(data, stations, fail);

  for (const s of stations) {
    const w = s.slug;
    const nums = new Set();   // номери всіх виходів станції
    const accessOf = new Map();   // номер виходу → access: той самий вихід буває в двох вестибюлях (Іподром)
    // Рядок «ліфт, сходи» під назвою станції (exitAccess.js → stationAccessText)
    if (typeof s.escalator !== 'boolean') fail(`${w}: escalator має бути true або false`);
    if (s.stairs !== undefined && (s.stairs !== true || s.escalator !== true)) fail(`${w}: stairs — лише true і лише з escalator: true`);
    if (s.escalator_note !== undefined && (s.escalator !== true || !ESCALATOR_NOTES.has(s.escalator_note))) fail(`${w}: escalator_note ${JSON.stringify(s.escalator_note)} — лише «лише до платформи» чи «лише з платформи» і лише з escalator: true`);
    const positions = (s.directions || []).flatMap(d => (d.exits || []).flatMap(ex => ex.positions || []));
    if (s.lift_then_stairs !== undefined && (s.lift_then_stairs !== true || !positions.some(p => p.isLift))) fail(`${w}: lift_then_stairs — лише true і лише де є ліфт (isLift)`);
    const liftExit = Object.values(s.exits_catalog || {}).some(g => (g?.exit_numbers || []).some(e => e.access === 'lift'));
    if (s.lift_exits_incomplete !== undefined && (s.lift_exits_incomplete !== true || !liftExit)) fail(`${w}: lift_exits_incomplete — лише true і лише де позначено хоч один вихід з ліфтом (access "lift")`);
    if (positions.some(p => p.isEscalator) && s.escalator !== true) fail(`${w}: є позиція з ескалатором, а escalator не true`);
    if (positions.some(p => p.isStairs) && s.escalator !== false && !STAIRS_FROM_PLATFORM.has(w)) fail(`${w}: є позиція зі сходами (isStairs), а escalator не false`);
    for (const [id, g] of Object.entries(s.exits_catalog || {})) {
      const seen = new Set();
      for (const e of g?.exit_numbers || []) {
        const ew = `${w} exits_catalog.${id} вихід ${JSON.stringify(e.num)}`;
        if (e.num == null || !/^\d+[а-яa-z]?$/i.test(String(e.num))) fail(`${ew}: num має бути номером виходу`);
        if (seen.has(String(e.num))) fail(`${ew}: номер повторюється у вестибюлі`);
        seen.add(String(e.num));
        nums.add(String(e.num));
        if (e.access != null && !ACCESS.has(e.access)) fail(`${ew}: невідоме access ${JSON.stringify(e.access)}`);
        if (e.access === 'lift' && (s.lift_then_stairs || !positions.some(p => p.isLift))) fail(`${ew}: access "lift" — ліфт на вулицю, а ${s.lift_then_stairs ? 'в станції lift_then_stairs (з вестибюля сходи)' : 'до платформи ліфта немає (isLift)'}`);
        if (accessOf.has(String(e.num)) && accessOf.get(String(e.num)) !== e.access) fail(`${ew}: в іншому вестибюлі цей самий вихід має інше access`);
        accessOf.set(String(e.num), e.access);
        if (e.coordinates != null) {
          if (swapped(e.coordinates)) fail(`${ew}: координати переставлено — має бути [довгота, широта]`);
          else if (!inKyiv(e.coordinates)) fail(`${ew}: координати ${JSON.stringify(e.coordinates)} поза Києвом`);
        }
        const text = String(e.text ?? '');
        const bad = (text.match(/<[^>]*>/g) || []).filter(t => !ALLOWED_TAG.test(t));
        if (bad.length) fail(`${ew}: у тексті дозволено лише <br>, знайдено ${bad.join(' ')}`);
        if (/<br>\s*<br>|^\s*<br>|<br>\s*$/.test(text)) fail(`${ew}: порожній рядок у тексті (зайвий <br>)`);
        if (text !== text.trim()) fail(`${ew}: пробіли на початку чи в кінці тексту`);
        if (e.transfer_to != null && !slugs.has(e.transfer_to)) fail(`${ew}: transfer_to на невідому станцію ${e.transfer_to}`);
      }
    }
    for (const st of s.connections?.stops || []) {
      if (!nums.has(String(st.exit))) fail(`${w} зупинка «${st.name}»: на станції немає виходу ${JSON.stringify(st.exit)}`);
    }
    const sch = s.schedule;
    if (sch && metroMin(sch.close) <= metroMin(sch.open)) fail(`${w}: закриття ${sch.close} раніше за відкриття ${sch.open}`);
    for (const [t, v] of Object.entries(sch?.trains || {})) {
      if (metroMin(v.last) <= metroMin(v.first)) fail(`${w} поїзди на «${t}»: останній ${v.last} раніше за перший ${v.first}`);
    }
    const froms = new Set();
    for (const d of s.directions || []) {
      if (froms.has(d.from)) fail(`${w}: напрямок «${d.from}» повторюється`);
      froms.add(d.from);
      for (const ex of d.exits || []) {
        if (!ex.positions?.length) fail(`${w} «${d.from}» вихід ${ex.id}: немає жодної позиції (вагон і двері)`);
        for (const p of ex.positions || []) {
          const pw = `${w} «${d.from}» позиція ${p.id}`;
          for (const [field, max] of [['wagon', WAGONS], ['doors', DOORS]]) {
            const v = String(p[field] ?? '');
            if (v.includes('–')) { fail(`${pw}: ${field} «${v}» — тире замість дефіса`); continue; }
            if (numsOf(v).some(n => !Number.isInteger(n) || n < 1 || n > max)) fail(`${pw}: ${field} «${v}» поза 1–${max}`);
          }
        }
      }
    }
  }
  return errors;
}

/**
 * @param {any} gs — розібраний ground-stops.json
 * @param {any} stationsData — розібраний stations.json
 * @returns {string[]} помилки
 */
export function lintGroundStops(gs, stationsData) {
  const errors = [];
  const fail = msg => { if (errors.length < 30) errors.push(msg); };
  if (gs?.schema !== 1) return [`ground-stops.json: schema має бути 1, а не ${JSON.stringify(gs?.schema)}`];
  if (typeof gs.version !== 'number') fail(`ground-stops.json: version має бути числом, а не ${JSON.stringify(gs.version)}`);
  else if (!/^\d{8}$/.test(String(gs.version)) || isFutureVersion(gs.version)) fail(`ground-stops.json: version ${JSON.stringify(gs.version)} — не РРРРММДД`);
  if (!Array.isArray(gs.stops) || gs.stops.length < 500) return [...errors, 'ground-stops.json: stops порожній чи замалий'];
  if (!Array.isArray(gs.routes) || gs.routes.length < 100) return [...errors, 'ground-stops.json: routes порожній чи замалий'];

  const exits = new Map();   // slug → Set(номери виходів)
  for (const s of stationsData?.stations || []) {
    exits.set(s.slug, new Set(Object.values(s.exits_catalog || {})
      .flatMap(g => (g?.exit_numbers || []).map(e => String(e.num)))));
  }
  gs.stops.forEach((st, i) => {
    const w = `ground-stops.json stops[${i}]`;
    if (!Array.isArray(st) || st.length !== 4) { fail(`${w}: має бути [назва, довгота, широта, near]`); return; }
    const [name, lon, lat, near] = st;
    if (typeof name !== 'string' || !name.trim()) fail(`${w}: немає назви`);
    if (!inKyiv([lon, lat])) fail(`${w} «${name}»: координати [${lon}, ${lat}] поза Києвом${swapped([lon, lat]) ? ' (переставлено?)' : ''}`);
    if (!Array.isArray(near)) { fail(`${w}: near має бути масивом`); return; }
    for (const n of near) {
      const [slug, num, m] = Array.isArray(n) ? n : [];
      if (!exits.has(slug)) fail(`${w} «${name}»: near на невідому станцію ${JSON.stringify(slug)}`);
      else if (!exits.get(slug).has(String(num))) fail(`${w} «${name}»: у ${slug} немає виходу ${JSON.stringify(num)}`);
      if (!Number.isFinite(m) || m < 0) fail(`${w} «${name}»: відстань ${JSON.stringify(m)}`);
    }
  });
  gs.routes.forEach((r, i) => {
    const w = `ground-stops.json routes[${i}]`;
    const [kind, ref, to, seq] = Array.isArray(r) ? r : [];
    if (!KINDS.has(kind)) fail(`${w}: невідомий вид ${JSON.stringify(kind)}`);
    if (typeof ref !== 'string' || !ref) fail(`${w}: немає номера маршруту`);
    if (typeof to !== 'string') fail(`${w} ${ref}: немає напрямку`);
    if (!Array.isArray(seq) || seq.length < 2) { fail(`${w} ${ref}: менше двох зупинок`); return; }
    if (seq.some(j => !Number.isInteger(j) || j < 0 || j >= gs.stops.length)) fail(`${w} ${ref}: індекс зупинки поза списком`);
  });

  // intervals: { "вид|номер": [пік, день, вечір, вихідні] }, хв; null — немає даних (ground-intervals.py)
  const iv = gs.intervals;
  if (!iv || typeof iv !== 'object' || Array.isArray(iv)) return [...errors, 'ground-stops.json: intervals має бути об\'єктом'];
  const known = new Set(gs.routes.map(r => `${r?.[0]}|${r?.[1]}`));
  const keys = Object.keys(iv);
  if (keys.length < MIN_INTERVALS) fail(`ground-stops.json: intervals лише для ${keys.length} маршрутів`);
  for (const k of keys) {
    const v = iv[k];
    if (!known.has(k)) fail(`ground-stops.json intervals «${k}»: такого маршруту немає`);
    if (!Array.isArray(v) || v.length !== 4 || v.every(x => x === null)
        || v.some(x => x !== null && !(Number.isInteger(x) && x > 0 && x <= MAX_INTERVAL_MIN))) {
      fail(`ground-stops.json intervals «${k}»: ${JSON.stringify(v)} — має бути 4 інтервали у хвилинах`);
    }
  }

  // hours: { "вид|номер|кінцева": [рейс, будні, вихідні?] }, хв; межі руху — парами від півночі (ground-intervals.py)
  const hours = gs.hours;
  if (!hours || typeof hours !== 'object' || Array.isArray(hours)) return [...errors, 'ground-stops.json: hours має бути об\'єктом'];
  const dirs = new Set(gs.routes.map(r => `${r?.[0]}|${r?.[1]}|${r?.[2]}`));
  if (Object.keys(hours).length < MIN_HOURS) fail(`ground-stops.json: hours лише для ${Object.keys(hours).length} напрямків`);
  const isSpans = s => Array.isArray(s) && s.length % 2 === 0
    && s.every((m, i) => Number.isInteger(m) && m >= DAY_START_MIN && m <= DAY_START_MIN + 1620 && (!i || m >= s[i - 1]));
  for (const [k, v] of Object.entries(hours)) {
    if (!dirs.has(k)) fail(`ground-stops.json hours «${k}»: такого напрямку немає`);
    const [ride, ...days] = Array.isArray(v) ? v : [];
    if (!Number.isInteger(ride) || ride < 1 || ride > MAX_RIDE_MIN || days.length < 1 || days.length > 2
        || !days.every(isSpans) || !days.some(s => s.length)) {
      fail(`ground-stops.json hours «${k}»: ${JSON.stringify(v)} — має бути [хвилини рейсу, межі руху в будні, у вихідні]`);
    }
  }
  return errors;
}

/**
 * Години автобуса на час тривоги (alert_closures[].bus_hours у stations.json) і ті, що в розкладі
 * (hours у ground-stops.json): від першого до останнього рейсу, поки він їздить в обидва боки. Розклад
 * щотижня оновлюється сам, а stations.json — ні, тож лише попередження.
 * @param {any} stationsData — розібраний stations.json
 * @param {any} gs — розібраний ground-stops.json
 * @returns {string[]} «1М, weekday: у stations.json 05:50–21:06, у розкладі 05:55–21:10»
 */
export function alertBusDrift(stationsData, gs) {
  const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const out = [];
  for (const r of stationsData?.alert_closures || []) {
    const ref = /^Автобус (\S+):/.exec(r.banner_bus || '')?.[1];
    const dirs = Object.entries(gs?.hours || {}).filter(([k]) => k.startsWith(`bus|${ref}|`)).map(([, h]) => h);
    if (!ref || !r.bus_hours || !dirs.length) continue;
    for (const [i, day] of [[1, 'weekday'], [2, 'weekend']]) {
      const spans = dirs.map(h => h[i] || h[1]).filter(s => s.length);
      const now = spans.length ? `${hhmm(Math.max(...spans.map(s => s[0])))}–${hhmm(Math.min(...spans.map(s => s[s.length - 1])))}` : 'не їздить';
      const ours = r.bus_hours[day].join('–');
      if (ours !== now) out.push(`${ref}, ${day}: у stations.json ${ours}, у розкладі ${now}`);
    }
  }
  return out;
}

/**
 * Зупинки, прив'язані до закритих виходів. Це не помилка: застосунок сам веде до найближчого
 * відкритого (openExitFor), а закрити вихід у stations.json часом треба терміново, не чекаючи
 * перерахунку ground-stops.json. Тож лише попередження.
 * @param {any} gs — розібраний ground-stops.json
 * @param {any} stationsData — розібраний stations.json
 * @returns {string[]} «станція, вихід N: зупинок M»
 */
export function closedExitLinks(gs, stationsData) {
  const bySlug = new Map((stationsData?.stations || []).map(s => [s.slug, s]));
  const count = new Map();
  for (const st of gs?.stops || []) {
    for (const [slug, num] of st?.[3] || []) {
      const s = bySlug.get(slug);
      if (!s || isExitOpen(s, num)) continue;
      const key = `${s.name}, вихід ${num}`;
      count.set(key, (count.get(key) || 0) + 1);
    }
  }
  return [...count].map(([k, n]) => `${k}: зупинок ${n}`);
}
