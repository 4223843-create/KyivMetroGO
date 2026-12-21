// Суворіша перевірка даних для CI (npm run validate:data) — понад validateStationsData,
// яку застосунок застосовує до кожного завантаженого stations.json. Тут те, що
// не ламає застосунок, але дає неправду людям: переставлені координати, вагон 7,
// двері 5, «1–2» через тире, повтори номерів, биті посилання ground-stops.json.
// Застосунок цих правил не застосовує: дрібна помилка не має відкидати всі дані.

const KYIV = { lon: [30.2, 31.0], lat: [50.2, 50.7] };
const WAGONS = 5;   // склади київського метро — 5 вагонів
const DOORS  = 4;   // дверей з боку платформи у вагоні
const ALLOWED_TAG = /^<br>$/;
const KINDS = new Set(['bus', 'trolley', 'tram', 'minibus']);

const inKyiv = c => Array.isArray(c) && c.length === 2 && c.every(Number.isFinite)
  && c[0] >= KYIV.lon[0] && c[0] <= KYIV.lon[1] && c[1] >= KYIV.lat[0] && c[1] <= KYIV.lat[1];
const swapped = c => Array.isArray(c) && c.length === 2 && inKyiv([c[1], c[0]]);

/** Номери вагонів/дверей зі значення «2», «1-2», «3, 4». */
const numsOf = v => String(v ?? '').split(/[,-]/).map(x => Number(x.trim()));

/**
 * @param {any} data — розібраний stations.json
 * @returns {string[]} помилки
 */
export function lintStationsData(data) {
  const errors = [];
  const fail = msg => errors.push(msg);
  if (typeof data?.version !== 'number') fail(`version має бути числом, а не ${JSON.stringify(data?.version)}`);
  const stations = Array.isArray(data?.stations) ? data.stations : [];
  const slugs = new Set(stations.map(s => s?.slug));

  for (const s of stations) {
    const w = s.slug;
    for (const [id, g] of Object.entries(s.exits_catalog || {})) {
      const seen = new Set();
      for (const e of g?.exit_numbers || []) {
        const ew = `${w} exits_catalog.${id} вихід ${JSON.stringify(e.num)}`;
        if (e.num == null || !/^\d+[а-яa-z]?$/i.test(String(e.num))) fail(`${ew}: num має бути номером виходу`);
        if (seen.has(String(e.num))) fail(`${ew}: номер повторюється у вестибюлі`);
        seen.add(String(e.num));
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
    const froms = new Set();
    for (const d of s.directions || []) {
      if (froms.has(d.from)) fail(`${w}: напрямок «${d.from}» повторюється`);
      froms.add(d.from);
      for (const ex of d.exits || []) {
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
  if (!/^\d{8}$/.test(String(gs.version ?? ''))) fail(`ground-stops.json: version ${JSON.stringify(gs.version)} — не РРРРММДД`);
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
  return errors;
}
