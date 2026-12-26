// ══ FEATURE: ПОШУК ЗА АДРЕСОЮ → НАЙБЛИЖЧІ СТАНЦІЇ ПІШКИ ══
// Дані — public/addresses.json (scripts/build-addresses.py): адреси з ГІС Києва,
// відстані — пішохідним маршрутом по мережі OSM. Для кожного будинку 3 найближчі
// станції з номером виходу; для кожної вулиці — станції вздовж неї.
// Файл вантажиться лише при першому пошуку; у PWA він у precache, в APK — у збірці.
//
// Публічне API:
//   addressResultsHtml(query, onLoaded) → string ('' — нічого)
//   prefetchAddresses() → void
//   addressesPending()  → boolean

import { state } from '../core/state.js';
import { lineTextColor } from '../ui/components.js';
import { escapeHtml } from '../ui/html.js';
import { searchTokens, queryWordsForExits } from '../data/exitSearch.js';
import { appFileUrl } from '../core/appUrl.js';
import { exitPoint, walkRouteUrl } from './walkRoute.js';
import { locatedPoint, haversineKm, KHRESHCHATYK } from './currentLocation.js';
import { FAR_M, FAR_TEXT, OTHER_BANK, stationsNearPoint } from './stopSearch.js';
import { openExitFor } from '../domain/openExits.js';
import { liftOnlyExits, noLiftAccessText } from './liftExits.js';
import { isStationClosed, isVestibuleClosed, stationColor } from '../domain/vestibules.js';
import { districtBank, isOtherBank, pointBank } from '../domain/banks.js';

const MAX_BLOCKS     = 3;    // скільки адрес / вулиць показувати розгорнуто
const MAX_STREETS    = 6;    // скільки вулиць показувати списком
const WALK_M_PER_MIN = 75;   // ~4,5 км/год

let _data    = null;   // { exits, streets: [...], dupNames: Set }
let _loading = null;
let _pending = false;  // файл саме вантажиться
/** @type {{ address:string, lat:number, lon:number }|null} */
let _here    = null;   // місце людини, якщо запит підставила геолокація (див. _houseBlock)

const _url = () => appFileUrl('addresses.json');

let _onLoaded = null;

function _load(onLoaded) {
  if (onLoaded) _onLoaded = onLoaded;
  if (_loading) return;
  _pending = true;
  _loading = fetch(_url())
    .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then(json => {
      if (json?.schema !== 2 || !json.streets) return;
      const seen = new Set();
      const dupNames = new Set();
      // alias — інша назва з реєстру («Проєктна 13141» для «вулиця Дмитрівська»)
      const streets = json.streets.map(([name, district, rawHouses, rawParts, alias = '']) => {
        if (seen.has(name)) dupNames.add(name);
        seen.add(name);
        return { name, district, rawHouses, rawParts, tokens: searchTokens(`${name} ${alias}`) };
      });
      _data = { exits: json.exits, streets, dupNames };
    })
    .catch(() => { _loading = null; })   // наступний пошук спробує ще раз
    .then(() => { _pending = false; _onLoaded?.(!!_data); });
}

/** Завантажує адреси заздалегідь (тур показує пошук адреси). */
export function prefetchAddresses() {
  if (!_data) _load();
}

/** true — адреси ще вантажаться, тож «нічого не знайдено» казати рано. */
export const addressesPending = () => _pending;
/** false — файл адрес не завантажився (або ще не просили). */
export const addressesReady = () => !!_data;

// «5-А» → «5а», «20-22» лишається (дефіс між цифрами — діапазон)
const _normHouse = h => h.toLowerCase().replace(/\s/g, '').replace(/-(?=\D)/g, '');
const _lead      = h => parseInt(h, 10) || 0;

function _houses(street) {
  if (!street.houses) {
    street.houses = street.rawHouses ? street.rawHouses.split('|').map(entry => {
      const p = entry.split(' ');
      const near = [];
      for (let i = 1; i + 1 < p.length; i += 2) near.push({ exit: +p[i], m: +p[i + 1] * 10 });
      return { house: p[0], key: _normHouse(p[0]), lead: _lead(p[0]), near };
    }) : [];
  }
  return street.houses;
}

function _parts(street) {
  if (!street.parts) {
    street.parts = street.rawParts ? street.rawParts.split('|').map(entry => {
      const [exit, d, first, last] = entry.split(' ');
      return { exit: +exit, m: +d * 10, first, last };
    }) : [];
  }
  return street.parts;
}

/**
 * Вага вулиці для порядку однойменних: центральніші й ближчі до метро — вище
 * (Прорізна в центрі перед Прорізною на Святошині). Найменше по частинах вулиці:
 * пішки до виходу + від виходу до Хрещатика по прямій. Без станцій поруч — у кінець.
 */
function _rank(street) {
  if (street.rank !== undefined) return street.rank;
  let best = 1e9;   // не Infinity: Infinity − Infinity у sort дає NaN
  for (const p of _parts(street)) {
    const [slug, num] = _data.exits[p.exit] ?? [];
    const point = slug ? exitPoint(slug, num) : null;
    if (!point) continue;
    const [lon, lat] = point.coordinates;
    best = Math.min(best, p.m + haversineKm(KHRESHCHATYK, { lat, lon }) * 1000);
  }
  if (state.stationsData) street.rank = best;   // без даних станцій — не кешувати
  return best;
}

// Станцій поруч немає зовсім (такого в даних нема, але про всяк випадок) — лише примітка.
// Далекі станції показуємо (Linka 2026-12-24: найближче метро для будь-якої адреси)
const _FAR_ROW = `<div class="search-addr-note">${FAR_TEXT}</div>`;

function _distText(m) {
  const dist = m < 1000 ? `${m} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`;
  // Далі 5 км пішки не підуть — лише відстань, щоб знати, до якого метро доїхати (Linka 2026-12-24)
  if (m > FAR_M) return dist;
  return `${dist} · ${Math.max(1, Math.round(m / WALK_M_PER_MIN))} хв`;
}

function _streetTitle(street) {
  const name = escapeHtml(street.name);
  return _data.dupNames.has(street.name) && street.district
    ? `${name} <span class="search-addr-district">${escapeHtml(street.district)}</span>`
    : name;
}

/** Посилання «Маршрут» від адреси до виходу (або '' — немає координат). */
function _routeLink(slug, num, origin, stationName, m = 0) {
  if (origin === undefined) return '';
  const point = exitPoint(slug, num);
  if (!point) return '';
  const label = `${stationName}, вихід ${point.num}`;
  return `<a class="search-route" href="${escapeHtml(walkRouteUrl(origin, point.coordinates, label, undefined, m > FAR_M))}" target="_blank" rel="noopener"
    aria-label="Прокласти маршрут до виходу ${escapeHtml(num)}">Маршрут</a>`;
}

/** Уся станція не працює (temporarily_closed): до неї не ведемо. */
const _closedStation = exit => isStationClosed(state.stationsData?.[_data.exits[exit]?.[0]]);

/**
 * Вихід із addresses.json, а якщо він зараз не працює (закритий вихід чи вестибюль) —
 * найближчий відкритий тієї ж станції з довшою відстанню. null — відкритих немає
 * (зокрема коли закрита вся станція).
 * @returns {{ slug:string, num:string, m:number } | null}
 */
function _openExit(exit, m) {
  const [slug, num] = _data.exits[exit] ?? [];
  const s = state.stationsData?.[slug];
  if (!s) return slug ? { slug, num, m } : null;
  if (isStationClosed(s)) return null;
  const ok = openExitFor(s, num, m, (item, id) => isVestibuleClosed(slug, { ...item, id }), liftOnlyExits(s));
  return ok && { slug, num: ok.num, m: Math.round(ok.m / 10) * 10 };
}

/**
 * @param {string} [origin] — звідки «Маршрут»: адреса будинку, '' — від поточного
 *   місця; немає (вулиця без номера) — без «Маршруту»
 * @param {string} [address] — будинок («вулиця Левка Лукʼяненка, 21»): картка позначить вихід
 * @param {boolean} [other] — станція на іншому березі Дніпра
 */
function _stationRow({ slug, num, m }, hint, origin = undefined, address = '', other = false) {
  const s = state.stationsData?.[slug];
  if (!s) return '';
  const color = lineTextColor(stationColor(s));   // сірий, якщо станція закрита (зокрема через тривогу)
  // Будинок — картка позначить потрібний вихід (features/exitFocus.js)
  const focus = address ? ` data-exit="${escapeHtml(num)}" data-m="${m}" data-address="${escapeHtml(address)}"` : '';
  return `<div class="search-item search-addr-station" data-slug="${s.slug}"${focus} role="button" tabindex="0">
    <div class="search-item-line" style="background-color:${color}"></div>
    <div class="search-item-text"><span>${s.name}</span><span class="search-item-hint">${[`вихід ${escapeHtml(num)}`, hint,
      isStationClosed(s) ? 'зараз не працює' : '', noLiftAccessText(s)].filter(Boolean).join(' · ')}</span>${other ? OTHER_BANK : ''}</div>
    ${_routeLink(slug, num, origin, s.name, m)}
  </div>`;
}

function _block(title, note, rows) {
  if (!rows) return '';
  const noteHtml = note ? `<div class="search-addr-note">${note}</div>` : '';
  return `<div class="search-addr">
    <div class="search-addr-title">${title}</div>${noteHtml}
    ${rows}
  </div>`;
}

/** Найближчі станції будинку, що працюють, від ближчої. */
const _openNear = house => house.near.map(n => _openExit(n.exit, n.m)).filter(Boolean).sort((a, b) => a.m - b.m);

/** Будинок: 3 найближчі станції. */
function _houseBlock(street, house, note = '', titleHouse = house.house) {
  // Адресу підставила геолокація — маршрут від поточного місця, інакше від будинку
  const origin = _here ? '' : `${street.name}, ${titleHouse}, Київ`;
  const bank = _here ? pointBank([_here.lon, _here.lat]) : districtBank(street.district);
  const near = _openNear(house);
  const rows = near.map(n => _stationRow(n, _distText(n.m), origin, `${street.name}, ${titleHouse}`,
    isOtherBank(bank, n.slug, near[0]))).join('') || _FAR_ROW;
  return _block(`${_streetTitle(street)}, ${escapeHtml(titleHouse)}`, note, rows);
}

/**
 * Станції вздовж вулиці. Якщо котрась із них закрита, рахуємо їх знову з будинків:
 * для кожного — найближча з тих, що працюють (так само, як build-addresses.py).
 */
function _openParts(street) {
  const parts = _parts(street);
  if (!parts.some(p => _closedStation(p.exit))) return parts;
  const bySlug = new Map();
  for (const h of _houses(street)) {
    const n = h.near.find(x => !_closedStation(x.exit));
    if (!n) continue;
    const slug = _data.exits[n.exit]?.[0];
    const p = bySlug.get(slug);
    if (!p) { bySlug.set(slug, { ...n, first: h.house, last: h.house }); continue; }
    if (n.m < p.m) { p.exit = n.exit; p.m = n.m; }
    p.last = h.house;
  }
  return bySlug.size ? [...bySlug.values()] : parts;
}

/** Вулиця без номера: станції вздовж неї з діапазонами будинків. */
function _streetBlock(street, title = _streetTitle(street), note = '') {
  const parts = _openParts(street);
  let list = parts.map(p => ({ p, ex: _openExit(p.exit, p.m) })).filter(({ ex }) => ex);
  // Будинків у базі немає, а єдина станція поруч закрита: іншої не знаємо, тож показуємо її
  if (!list.length) list = parts.filter(p => _closedStation(p.exit))
    .map(p => ({ p, ex: { slug: _data.exits[p.exit][0], num: _data.exits[p.exit][1], m: p.m } }));
  const bank = districtBank(street.district);
  const rows = list.map(({ p, ex }) => {
    const range = !p.first ? ''
      : p.first === p.last ? `буд. ${escapeHtml(p.first)} · ` : `буд. ${escapeHtml(p.first)}–${escapeHtml(p.last)} · `;
    return _stationRow(ex, `${range}від ${_distText(ex.m)}`, undefined, '', isOtherBank(bank, ex.slug));
  }).join('') || _FAR_ROW;
  return _block(title, note, rows);
}

function _streetRow(street, hint) {
  return `<div class="search-addr-street" data-fill="${escapeHtml(street.name)} " role="button" tabindex="0">
    <span>${_streetTitle(street)}</span><span class="search-item-hint">${hint}</span>
  </div>`;
}

/** Будинок навпроти — як різниця в стільки номерів на своєму боці. */
const OTHER_SIDE = 10;
/** Різниця номерів на одному боці, за якої будинок ще «сусідній». */
const NEXT_DOOR = 4;

/**
 * Найближчий будинок за номером, краще з того самого боку вулиці (парні до парних,
 * непарні до непарних); якщо на ньому сусіди далеко — з протилежного.
 */
export function nearestHouse(houses, lead) {
  let best = null;
  let bestScore = Infinity;
  for (const h of houses) {
    if (!h.lead) continue;
    const score = Math.abs(h.lead - lead) + (h.lead % 2 === lead % 2 ? 0 : OTHER_SIDE);
    if (score < bestScore) { best = h; bestScore = score; }
  }
  return best;
}

/** «як для сусіднього буд. 41»; далекий за номером чи навпроти — просто «як для буд. 101». */
export const asForHouse = (h, lead) => {
  const diff = Math.abs(h.lead - lead);
  return `як для ${diff <= NEXT_DOOR && diff % 2 === 0 ? 'сусіднього ' : ''}буд. ${h.house}`;
};

/**
 * Будинки вулиці для номера з запиту: точний збіг, варіанти («5» → 5-А, 5-Б…)
 * або найближчий за номером. exact — будинок знайдено.
 * @returns {{ list: { house:any, titleHouse:string, note:string }[], exact:boolean } | null}
 *   null — будинків цієї вулиці немає в базі
 */
function _houseMatches(street, houseQuery) {
  const houses = _houses(street);
  if (!houses.length) return null;
  const key   = _normHouse(houseQuery);
  const exact = houses.filter(h => h.key === key);
  const found = list => ({ list: list.map(h => ({ house: h, titleHouse: h.house, note: '' })), exact: true });
  if (exact.length) return found(exact);

  // «5» → 5-А, 5-Б…; «24/» → 24/1…
  const variants = houses.filter(h => h.key.startsWith(key) && h.lead === _lead(key));
  if (variants.length) return found(variants);

  const lead = _lead(key);
  const near = lead ? nearestHouse(houses, lead) : null;
  if (!near) return { list: [], exact: false };
  return { list: [{ house: near, titleHouse: houseQuery, note: asForHouse(near, lead) }], exact: false };
}

/** Людина до 300 м від будинку (currentLocation.js), решта — похибка пішохідних відстаней. */
const HERE_SLACK_M = 400;
/**
 * Розбіжність відстаней (логарифм), за якої будинок ще той, біля якого людина: середня для
 * його станцій і окремо для найближчої. У 99,5 % адрес менша.
 */
const HERE_MISS = 0.5;
const HERE_MISS_NEAREST = 0.8;

/** Метрів по прямій від людини до виходу метро; Infinity — координат немає. */
function _straightHere([slug, num]) {
  const point = exitPoint(slug, num);
  if (!point) return Infinity;
  const [lon, lat] = point.coordinates;
  return haversineKm(_here, { lat, lon }) * 1000;
}

/** Розбіжність відстані пішки (з бази) з відстанню по прямій. */
const _missOf = (m, straight) => Math.abs(Math.log((m + 100) / (straight * 1.25 + 100)));

/**
 * Наскільки відстані будинку до метро розходяться з відстанями від людини; Infinity — він не тут.
 * @param {number} nearest — метрів по прямій від людини до найближчого виходу з усіх
 */
function _missHere(house, nearest) {
  // Три далекі станції можуть збігтися випадково, а до найближчої від людини буде не так далеко
  if (_missOf(house.near[0].m, nearest) > HERE_MISS_NEAREST) return Infinity;
  const misses = [];
  for (const { exit, m } of house.near) {
    const straight = _straightHere(_data.exits[exit]);
    if (straight === Infinity) continue;
    if (straight > m + HERE_SLACK_M) return Infinity;   // пішки не буває коротше, ніж по прямій
    misses.push(_missOf(m, straight));
  }
  return misses.length ? misses.reduce((a, b) => a + b, 0) / misses.length : Infinity;
}

/**
 * Вулиця, на якій стоїть людина. Геолокація підставляє лише назву й номер, а однойменні
 * вулиці є в різних кінцях міста й на різних берегах. null — такої в базі немає.
 */
function _streetHere(streets, houseQuery) {
  const key = _normHouse(houseQuery);
  const nearest = Math.min(..._data.exits.map(_straightHere));
  let best = null, bestMiss = HERE_MISS;
  for (const street of streets) {
    for (const h of _houses(street)) {
      if (h.key !== key || !h.near.length) continue;
      const miss = _missHere(h, nearest);
      if (miss < bestMiss) { best = street; bestMiss = miss; }
    }
  }
  return best;
}

/** Адреса, де стоїть людина, а відстаней до метро в базі немає: рахуємо від самого місця. */
function _hereBlock() {
  const { address, lat, lon } = _here;
  const point = /** @type {[number, number]} */ ([lon, lat]);
  const near = stationsNearPoint(point).map(([slug, num, m]) => ({ slug, num, m }));
  return _block(escapeHtml(address), '', near.map(n => _stationRow(n, `~${_distText(n.m)}`,
    '', address, isOtherBank(pointBank(point), n.slug, near[0]))).join('') || _FAR_ROW);
}

function _houseResults(street, houseQuery) {
  const m = _houseMatches(street, houseQuery);
  if (!m) {
    return [_streetBlock(street, `${_streetTitle(street)}, ${escapeHtml(houseQuery)}`,
      'будинків цієї вулиці немає в базі — станції біля вулиці')];
  }
  return Object.assign(m.list.map(x => _houseBlock(street, x.house,
    x.note && `будинку ${escapeHtml(houseQuery)} немає в базі — ${escapeHtml(x.note)}`, x.titleHouse)), { exact: m.exact });
}

/**
 * Запит → вулиці, що підходять, і номер будинку (або null). null — запит не схожий на адресу.
 * @returns {{ streets:any[], houseQuery:string|null } | null}
 */
function _parseQuery(query) {
  const words = searchTokens(query);
  if (!words.length || query.trim().length < 3) return null;
  // Номер будинку — останнє слово, що починається з цифри (якщо є ще й вулиця)
  let houseQuery = null;
  let lastNum = -1;
  words.forEach((w, i) => { if (/^\d/.test(w)) lastNum = i; });
  if (lastNum > 0) {
    houseQuery = words[lastNum];
    words.splice(lastNum, 1);
  }
  const streetWords = queryWordsForExits(words.join(' '));
  if (!streetWords.length) return null;
  const streets = _data.streets.filter(st =>
    streetWords.every(q => st.tokens.some(t => t.startsWith(q))))
    .sort((a, b) => _rank(a) - _rank(b));
  return { streets, houseQuery };
}

/** Чому addressDestinations() нічого не дала: адреси ще вантажаться / будинок далі 5 км від метро. */
let _destWhy = /** @type {''|'loading'|'far'} */ ('');
/** Причина порожнього списку останнього addressDestinations(): '' | 'loading' | 'far'. */
export const addressDestinationsWhy = () => _destWhy;

/**
 * Будинки для поля «куди» в «Маршруті»: кожен — з найближчим відкритим виходом метро.
 * [] — нічого (або дані ще вантажаться: тоді onLoaded покличуть після завантаження).
 * @param {string} query
 * @param {(ok: boolean) => void} [onLoaded]
 * @returns {{ label:string, house:string, district:string, note:string, other:boolean, slug:string, num:string, m:number }[]}
 */
export function addressDestinations(query, onLoaded) {
  _destWhy = '';
  if (!searchTokens(query).length || query.trim().length < 3) return [];
  // Без номера будинку адреса в «куди» не потрібна — не кажемо й «вантажаться»
  if (!_data) { _load(onLoaded); if (/\d/.test(query)) _destWhy = 'loading'; return []; }
  const parsed = _parseQuery(query);
  if (!parsed?.houseQuery) return [];
  const found = [], approx = [];
  let far = false;
  for (const street of parsed.streets) {
    const m = _houseMatches(street, parsed.houseQuery);
    if (!m) continue;
    for (const x of m.list) {
      const best = _openNear(x.house)[0];
      if (!best) far = true;
      if (!best || !state.stationsData?.[best.slug]) continue;
      (m.exact ? found : approx).push({
        label: `${street.name}, ${x.titleHouse}`,
        house: x.titleHouse,
        district: _data.dupNames.has(street.name) ? street.district : '',
        note: x.note,
        other: isOtherBank(districtBank(street.district), best.slug),
        ...best,
      });
    }
  }
  if (far && !found.length && !approx.length) _destWhy = 'far';
  return [...found, ...approx].slice(0, MAX_BLOCKS);
}

/**
 * HTML блоку «Адреси» для запиту, або '' якщо збігів немає / дані ще вантажаться.
 * @param {string}      query
 * @param {(ok: boolean) => void} [onLoaded] — завантаження закінчилось (ok — вдало): перемалювати
 */
export function addressResultsHtml(query, onLoaded) {
  const words = searchTokens(query);
  if (!words.length || query.trim().length < 3) return '';
  _here = locatedPoint(query.trim().toLowerCase());
  if (!_data) { _load(onLoaded); return ''; }

  const parsed = _parseQuery(query);
  if (!parsed) return '';
  const { streets, houseQuery } = parsed;
  if (!streets.length) return '';

  let blocks = [];
  if (_here && houseQuery) {
    const street = _streetHere(streets, houseQuery);
    blocks = street ? _houseResults(street, houseQuery) : [_hereBlock()];
  } else if (houseQuery) {
    // Спершу назви, де будинок є («перемоги 37» → Берестейський, 37), потім ті,
    // де показуємо сусідній будинок. Однойменні вулиці лишаються в порядку _rank:
    // центральна «прорізна 5» (сусідній буд.) вище за святошинську (точний збіг)
    const results = streets.map(st => ({ st, res: _houseResults(st, houseQuery) }));
    const exactNames = new Set(results.filter(r => r.res.exact).map(r => r.st.name));
    const found = [], approx = [];
    for (const { st, res } of results) {
      (exactNames.has(st.name) ? found : approx).push(...res.filter(Boolean));
    }
    blocks = [...found, ...approx].slice(0, MAX_BLOCKS);
  } else if (streets.length <= MAX_BLOCKS) {
    blocks = streets.map(st => _streetBlock(st)).filter(Boolean);
  }

  const html = blocks.length
    ? blocks.join('')
    : streets.slice(0, MAX_STREETS).map(st => _streetRow(st, 'введіть номер будинку')).join('');

  return `<div class="search-section-title">Адреси</div>${html}`;
}
