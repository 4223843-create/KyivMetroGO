import { positionId }          from '../data/positions.js';
import { state }               from '../core/state.js';
import { pill, lineTextColor } from '../ui/components.js';
import { LINE_COLOR }          from '../core/constants.js';
import { Icons }               from '../ui/icons.js';
import { getPref }             from '../core/prefs.js';
import { appNow }              from '../core/clock.js';
import { escapeHtml, richText } from '../ui/html.js';
import { exitTextHtml, kindMark, shortPlace } from '../ui/metroMarks.js';
import { splitExitTransport, normRef } from '../domain/signTransport.js';
import { accessExitNums, hoistToastText, liftToastText, stationAccessText } from '../domain/exitAccess.js';
import { highlightLifts, isLiftPos, withHoists } from '../features/liftExits.js';
import { idleWhen }            from '../features/idleRoutes.js';
import { isVestibuleClosed, isVestibuleReopened,
         isStationClosed, isStationReopened, isStationOutOfService, stationColor } from '../domain/vestibules.js';
import { alertClosureFor, alertDetail, currentAlertLevel, isAlertLineInService } from '../domain/airAlert.js';
import { intervalAt }          from '../domain/intervals.js';
import { dayMinutes }          from '../domain/serviceHours.js';

export { stationColor };

/**
 * Над виходами недоступної станції: «Станція тимчасово не працює» і кнопка
 * «Станція запрацювала? Повідомте розробника». Якщо людина вже відкрила її
 * в себе — лише «скасувати відкриття».
 */
export function renderStationClosedNotice(s) {
  if (isStationClosed(s)) {
    return `<div class="station-closed-notice">
      <div class="station-closed-title">Станція тимчасово не працює</div>
      <button type="button" class="station-reopen-btn">Станція запрацювала? Повідомте розробника</button>
    </div>`;
  }
  if (isStationReopened(s)) {
    return `<div class="vestibule-undo station-closed-undo"><button type="button" class="station-undo-btn">скасувати відкриття станції</button></div>`;
  }
  return '';
}

/** Тимчасова особливість руху на станції (поле service_note у stations.json). */
export function renderServiceNote(s, now = appNow()) {
  return _renderAlertClosure(s, now) + (s?.service_note ? `<div class="station-closed-notice station-service-note">
      <div class="station-closed-title">${escapeHtml(s.service_note)}</div>
    </div>` : '');
}

/**
 * Станція не працює під час тривоги (alert_closures у stations.json, стан — services/airAlert.js).
 * Уночі метро не ходить — без подробиць про поїзди й автобус.
 */
function _renderAlertClosure(s, now) {
  const rule = alertClosureFor(s);
  if (!rule) return '';
  return `<div class="station-closed-notice station-service-note station-alert-note">
      <div class="station-closed-title">${escapeHtml(rule.note)}</div>` +
    (rule.detail && isAlertLineInService(rule, now) ? `\n      <div class="station-alert-detail">${escapeHtml(alertDetail(rule, now))}</div>` : '') +
    `\n    </div>`;
}

function formatDirLabel(raw) {
  if (!raw) return raw;
  const match = raw.trim().match(/^([^\s&]+)(?:\s+|&nbsp;)(.*)$/i);
  if (!match) return richText(raw);
  return `${richText(match[1].toLowerCase())} <span class="dir-name-caps">${richText(match[2])}</span>`;
}

/** Атрибут data-target для підпису, що веде на іншу станцію (поля з stations.json). */
const navTargetAttr = slug => slug ? ` data-target="${richText(slug)}"` : '';

// Пересадку позначає поле transfer_to виходу в exits_catalog (stations.json),
// а не слова «пересадка» / «перехід» у підписі.
function formatLabel(exit) {
  const text       = exit.label.trim();
  const target = state.stationsData?.[exit.transfer_to];
  if (target) {
    const color = lineTextColor(LINE_COLOR[target.line]);
    return `<span class="transfer-label">` +
      `<span class="transfer-line" style="background:${color}"></span>` +
      `<span class="transfer-text">${richText(text)}</span>` +
      `<span class="transfer-line" style="background:${color}"></span>` +
      `</span>`;
  }
  return `<span class="exit-label-text">${richText(text)}</span>`;
}

// ══ ПЕРЕСАДКИ НА ІНШИЙ ТРАНСПОРТ (station.connections) ══

// Порядок видів скрізь: трамвай, тролейбус, автобус, маршрутка (Linka, 2026-12-07)
const ROUTE_KINDS = [
  ['tram',    '🚋', 'трамвай'],
  ['trolley', '🚎', 'тролейбус'],
  ['bus',     '🚌', 'автобус'],
  ['minibus', '🚐', 'маршрутка'],
];
const KIND_RANK = Object.fromEntries(ROUTE_KINDS.map(([k], i) => [k, i]));

/** Ранг зупинки — найперший вид транспорту на ній. Зупинки йдуть від найближчої (Linka, 2026-12-22);
 *  ранг вирішує лише за однакової або невідомої відстані. */
const _stopRank = st => Math.min(ROUTE_KINDS.length,
  ...Object.keys(st.routes || {}).filter(k => st.routes[k]?.length).map(k => KIND_RANK[k] ?? ROUTE_KINDS.length));
const _byDistance = stops => [...stops].sort((a, b) =>
  (a.distance_m ?? Infinity) - (b.distance_m ?? Infinity) || _stopRank(a) - _stopRank(b));

/** Підпис маршруту, що сюди лише прибуває (stop.terminal = end). */
const ARRIVAL_LABEL = 'кінцева, тільки висадка';

/** Куди їде маршрут від зупинки: кінцеві з порядку зупинок міського ГІС або «кінцева, тільки висадка». */
function _towardLabel(ends, term) {
  if (ends?.length) return ends.map(shortPlace).join(' / ').replace(/'/g, 'ʼ');
  return term === 'end' ? ARRIVAL_LABEL : '';
}

/** Напрямок по назвах: на новий рядок іде лише та, що не вмістилася, і завжди цілою —
 *  «вул. Старовокзальна», «просп. Відрадний» (Linka, 2026-12-26). */
const _destHtml = dest => dest.replace(/(,| \/) /g, '$1\n').split('\n')
  .map(name => `<span class="exit-route-way">${exitTextHtml(name)}</span>`).join(' ');

/**
 * Вид транспорту, номери маршрутів і напрямок; однакові напрямки — одним рядком (Linka, 2026-12-21).
 * sign — {вид: {маршрут: напрямок з таблички метро}}; без нього — кінцева з towards
 * ({вид: {маршрут: [кінцева, …]}}), тож підписаний кожен маршрут (Linka, 2026-12-22).
 * terminal — {вид: {маршрут: start|end|both}}.
 * Вид — значком або словом («більше тексту»); тап по значку з номерами називає вид
 * (stationEvents.js), напрямок і так видно в рядку.
 * idle(вид, маршрут) — коли маршрут піде («перший ~06:16»), якщо зараз не ходить: такі — останнім
 * рядком «зараз не ходять», без напрямків; напрямок — на тап (Linka, 2026-12-26).
 */
function routeGroups(routes, terminal = {}, sign = null, towards = {}, idle = () => '') {
  const group = (icon, title, chips, dest = '') =>
    `<span class="exit-routes-group" data-kind-label="${title}"><span class="exit-routes-link">${kindMark(icon, title)} ` +
    chips.join(' ') + `</span>` +
    (dest ? ` <span class="exit-route-dest">${_destHtml(dest)}</span>` : '') +
    `</span>`;
  // Номери маршрутів — з міського ГІС, тож екрануємо, як і назви зупинок
  const chip = r => `<span class="exit-route-chip">${escapeHtml(r)}</span>`;
  const idleChip = (r, dest, when) =>
    `<span class="exit-route-chip" data-toast="${richText(`${r}: ${dest ? `${dest}\n` : ''}${when}`)}">${escapeHtml(r)}` +
    (dest ? `<span class="sr-only"> ${richText(dest)}</span>` : '') + `</span>`;
  const idleGroups = [];
  let idleCount = 0;
  const rows = ROUTE_KINDS
    .filter(([key]) => routes[key]?.length)
    .flatMap(([key, icon, title]) => {
      const byDest = new Map(); // напрямок → { signed, refs }
      const idleChips = [];
      for (const r of routes[key]) {
        const onSign = sign?.[key]?.[normRef(r)];
        const dest = onSign ? shortPlace(onSign) : escapeHtml(_towardLabel(towards[key]?.[r], terminal[key]?.[r]));
        const when = idle(key, r);
        if (when) { idleChips.push(idleChip(r, dest, when)); continue; }
        const row = byDest.get(dest) ?? { signed: false, refs: [] };
        row.signed ||= !!onSign;
        row.refs.push(r);
        byDest.set(dest, row);
      }
      if (idleChips.length) idleGroups.push(group(icon, title, idleChips));
      idleCount += idleChips.length;
      // Спершу маршрути з таблички, потім решта
      return [...byDest].sort(([, x], [, y]) => (x.signed ? 0 : 1) - (y.signed ? 0 : 1))
        .map(([dest, { refs }]) => group(icon, title, refs.map(chip), dest));
    });
  if (idleCount) {
    rows.push(`<span class="exit-routes-idle"><span class="exit-route-dest">зараз не ${idleCount > 1 ? 'ходять' : 'ходить'}</span>${idleGroups.join('')}</span>`);
  }
  return rows;
}

// Табличка метро називає місцевість або вулицю, а кінцева зветься інакше
const _WAY_SYN = [
  ['пасаж', 'центр'],   // Київ-Пасажирський — Залізничний вокзал «Центральний»
  ['севру', 'багри'],   // вул. Галини Севрук — Багринова гора
  ['пирог', 'архіт'],   // музей с. Пирогів — Національний музей народної архітектури
  ['троєщ', 'милос'],   // Троєщина — вул. Милославська
  ['виног', 'варша'],   // Виноградар — ж/к «Варшавський мікрорайон»
  ['новоб', 'ринок'],   // ж/м Новобіличі — Ринок
  ['мінсь', 'сошен'],   // Мінський масив — вул. Сошенка
  ['курба', 'зодчи'],   // просп. Леся Курбаса — вул. Зодчих
  ['автог', 'відра'],   // Автогенний завод — просп. Відрадний
  ['милос', 'радун'],   // вул. Милославська — вул. Радунська
];
// Загальні слова, за якими місця не порівнюємо
const _WAY_STOP = new Set(['метро', 'просп', 'площа', 'площі', 'площу', 'вулиц', 'масив', 'музей', 'музею', 'станц', 'київ', 'націо']);
function _stems(s) {
  // Слова від чотирьох літер і абревіатури («у бік Водогону (ДВС)» — «с. ДВС»)
  const st = new Set((String(s).replace(/<[^>]*>/g, ' ').match(/[\p{L}ʼ']{4,}|\p{Lu}{3,}/gu) ?? [])
    .map(w => w.toLowerCase().slice(0, 5)).filter(w => !_WAY_STOP.has(w)));
  for (const [a, b] of _WAY_SYN) { if (st.has(a)) st.add(b); if (st.has(b)) st.add(a); }
  return st;
}
/** Напрямок з таблички («майдану Незалежності») і кінцева зупинки («Майдан Незалежності») — одне місце?
 *  Порівнюємо початки слів (відмінки міняють закінчення). */
function _sameWay(dest, end) {
  const a = _stems(dest), b = _stems(end);
  return [...a].some(w => b.has(w));
}

/**
 * Напрямки з таблички, що справді стосуються цієї зупинки (Linka, 2026-12-21: зупинки різних
 * напрямків — окремими рядками). Напрямок ховаємо, якщо звідси маршрут їде в інший бік або тут
 * лише висадка. Якщо назви просто різні (на табличці — вулиця дорогою, а не кінцева) і біля
 * виходу маршрут має один напрямок — показуємо.
 */
function _signAt(st, sign, here, all) {
  if (!sign) return null;
  const out = {};
  const endsOf = (list, key, ref) => new Set(list.flatMap(o => Object.entries(o.towards?.[key] ?? {})
    .filter(([r]) => normRef(r) === ref).flatMap(([, e]) => e)));
  for (const [key, rs] of Object.entries(st.routes || {})) {
    for (const r of rs) {
      const ref = normRef(r), dest = sign[key]?.[ref];
      if (!dest) continue;
      const ends = st.towards?.[key]?.[r] ?? [];
      if (st.terminal?.[key]?.[r] === 'end' && !ends.length) continue;
      let ways = dest.split(' / ');
      if (ends.length === 1) {
        const others = [...endsOf(all, key, ref)].filter(e => e !== ends[0]);
        const single = ways.length === 1 && endsOf(here, key, ref).size === 1;
        ways = ways.filter(d => _sameWay(d, ends[0]) || (single && !others.some(e => _sameWay(d, e))));
        // Табличка називає обидва боки разом («Контрактова площа, Пуща-Водиця») — лишаємо свій
        ways = ways.map(d => d.split(', ')
          .filter(w => _sameWay(w, ends[0]) || !others.some(e => _sameWay(w, e))).join(', ')).filter(Boolean);
      }
      if (ways.length) (out[key] ??= {})[ref] = ways.join(' / ');
    }
  }
  return out;
}

const roundMeters = m => Math.max(5, Math.round(m / 5) * 5);

/** «, 15 м» або «, 15–110 м» (зупинки в обидва боки — діапазон, тап → підказка). */
function _stopDistance(st) {
  if (!Number.isFinite(st.distance_m)) return '';
  if (st.distance_m >= 1000) return `, ${fmtWalk(st.distance_m)}`;   // станції швидкісного трамвая — до 5 км
  const lo = roundMeters(st.distance_m);
  const hi = Number.isFinite(st.distance_max) ? roundMeters(st.distance_max) : lo;
  return hi > lo
    ? `, <span class="exit-stop-range">${lo}–${hi}&nbsp;м</span>`
    : `, ${lo}&nbsp;м`;
}

/** Маршрутки (дані OSM) — лише з налаштуванням «Показувати маршрутки» (Linka, 2026-12-18). */
function _visibleRoutes(routes) {
  if (!routes || getPref('minibusesOsm') || !routes.minibus) return routes || {};
  const { minibus, ...rest } = routes;   // eslint-disable-line no-unused-vars
  return rest;
}

/** Зупинки, біля яких лишився хоч один маршрут. */
/** Вихід закритий: сам (temporarily_closed) чи весь його вестибюль (vestibule_closed). */
function _exitClosed(s, num) {
  return Object.values(s.exits_catalog || {}).some(v => (v.exit_numbers || []).some(n =>
    String(n.num) === String(num) && (n.temporarily_closed || v.vestibule_closed)));
}

function _visibleStops(stops) {
  return (stops || []).map(st => ({ ...st, routes: _visibleRoutes(st.routes) }))
    .filter(st => !st.routes || Object.values(st.routes).some(v => v?.length));
}

/**
 * Рядки з тією самою назвою й відстанню (власна зупинка виходу й копія від закритого
 * виходу) — одним рядком, якщо спільних маршрутів у них немає.
 */
function _joinSameStop(stops) {
  const out = [];
  for (const st of stops) {
    const same = st.distance_m != null && out.find(o => o.name === st.name && o.distance_m === st.distance_m
      && (o.distance_max ?? null) === (st.distance_max ?? null)
      && !Object.entries(st.routes || {}).some(([k, rs]) => rs.some(r => o.routes?.[k]?.includes(r))));
    if (!same) { out.push({ ...st }); continue; }
    same.routes = { ...same.routes };
    for (const [k, rs] of Object.entries(st.routes || {})) same.routes[k] = [...(same.routes[k] ?? []), ...rs];
    for (const f of ['towards', 'terminal', 'direction', 'one_way']) {
      if (!st[f]) continue;
      same[f] = { ...same[f] };
      for (const [k, v] of Object.entries(st[f])) {
        same[f][k] = Array.isArray(v) ? [...(same[f][k] ?? []), ...v] : { ...same[f][k], ...v };
      }
    }
  }
  return out;
}

function _stopsHtml(stops, idle, sign = null, all = stops) {
  return `<span class="pos-numbered-exit-stops">` + _byDistance(stops).map(st =>
    `<span class="exit-stop"><span class="exit-stop-name">${richText(st.name)}${_stopDistance(st)}` +
    `</span><span class="pos-numbered-exit-routes">${routeGroups(st.routes || {}, st.terminal, _signAt(st, sign, stops, all), st.towards, idle(st)).join('')}</span></span>`
  ).join('') + `</span>`;
}

/** Для routeGroups: коли піде маршрут цієї зупинки станції, якщо зараз не ходить. */
const _idleAt = (s, now) => (st = {}) => (kind, ref) => idleWhen(s.slug, st, kind, ref, now);

/**
 * Наземний транспорт біля виходу з номером num — увесь під катом «Транспорт ⌄»
 * (Linka, 2026-12-21). Транспорт з таблички (рядки в тексті виходу) переходить
 * до своєї зупинки, напрямок з таблички видно поруч з номером. Чи був маршрут
 * на табличці, видно з даних (рядок у тексті виходу), у картці це не позначаємо. Маршрути з таблички
 * без зупинки біля цього виходу — під назвою зупинки з інших виходів; рядки без номерів
 * («приміський транспорт до …») — текстом угорі.
 * Зупинки — connections.stops; якщо їх нема — лише маршрути (connections.ground).
 * Вимикається в налаштуваннях розробника — тоді транспорт з табличок лишається в тексті.
 */
export function renderExitRoutes(s, num, text = '', now = appNow()) {
  if (!getPref('showGroundTransport')) return '';
  const idle = _idleAt(s, now);
  const signed = splitExitTransport(text);
  const sign = {};
  // Той самий маршрут на табличці в обидва боки (Хрещатик: «🚌 62 Ботанічний сад», «🚌 62 Контрактова площа») —
  // обидва напрямки через « / », а не лише останній
  for (const r of signed.routes) {
    const k = sign[r.kind] ??= {}, ref = normRef(r.ref);
    k[ref] = k[ref] && r.dest && !k[ref].split(' / ').includes(r.dest) ? `${k[ref]} / ${r.dest}` : (k[ref] || r.dest);
  }
  const hasSign = signed.routes.length > 0;

  // Рядки from_closed_exit — транспорт закритого виходу біля найближчого відкритого (Linka, 2026-12-21);
  // щойно вихід відкриють (позначку знято), вони ховаються самі
  const stops = _visibleStops(s.connections?.stops?.filter(st => String(st.exit) === String(num)
    && (!st.from_closed_exit || _exitClosed(s, st.from_closed_exit))));
  const merged = _joinSameStop(stops);
  const parts = [];
  if (signed.notes.length) {
    parts.push(`<span class="exit-transport-notes">${signed.notes.map(n => `<span class="exit-transport-note">${exitTextHtml(n)}</span>`).join('')}</span>`);
  }
  const seen = new Set();
  const listed = routes => Object.entries(routes || {}).forEach(([k, rs]) => rs.forEach(r => seen.add(`${k}|${normRef(r)}`)));
  let body = '';
  if (merged.length) {
    merged.forEach(st => listed(st.routes));
    body = _stopsHtml(merged, idle, hasSign ? sign : null, s.connections.stops);
  } else {
    const routes = s.connections?.ground?.[num] && _visibleRoutes(s.connections.ground[num]);
    listed(routes);
    const groups = routes ? routeGroups(routes, {}, hasSign ? sign : null, {}, idle()) : [];
    if (groups.length) body = `<span class="pos-numbered-exit-routes">${groups.join('')}</span>`;
  }
  // Маршрути з таблички, яких немає серед зупинок цього виходу: назва зупинки —
  // з інших виходів станції (без відстані — вона рахована від іншого виходу),
  // а якщо ніде немає — рядок без назви
  const all = _byDistance(s.connections?.stops ?? []);
  const orphans = new Map(); // назва зупинки ('' — невідома) → {вид: [маршрути]}
  for (const r of signed.routes) {
    const key = `${r.kind}|${normRef(r.ref)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const at = all.find(st => (st.routes?.[r.kind] ?? []).some(q => normRef(q) === normRef(r.ref)));
    const name = at?.name ?? '';
    const routes = orphans.get(name) ?? {};
    (routes[r.kind] ??= []).push(r.ref);
    orphans.set(name, routes);
  }
  if (orphans.size) {
    parts.push(`<span class="pos-numbered-exit-stops">` + [...orphans].map(([name, routes]) =>
      `<span class="exit-stop${name ? '' : ' exit-stop--unnamed'}">${name ? `<span class="exit-stop-name">${richText(name)}</span>` : ''}` +
      `<span class="pos-numbered-exit-routes">${routeGroups(routes, {}, sign, {}, idle()).join('')}</span></span>`
    ).join('') + `</span>`);
  }
  if (body) parts.push(body);
  return parts.length ? _moreTransport(parts.join(''), 'транспорт') : '';
}

/** Текст виходу без рядків транспорту з табличок (вони під катом «Транспорт ⌄»). */
export function exitTextWithoutTransport(text) {
  return getPref('showGroundTransport') ? splitExitTransport(text).text : text;
}

/**
 * Транспорт із табличок — у тексті виходу, решта (зупинки поруч) — під катом
 * «Інший транспорт ⌄» (Linka, 2026-12-10). Коли в тексті виходу транспорту
 * немає — просто «Транспорт ⌄» (Linka, 2026-12-11). Тап — stationEvents.js.
 */
function _moreTransport(html, label) {
  // «Більше кнопок» (html.menu-labels-off): замість слова — значки видів транспорту, якими звідси можна поїхати
  const icons = ROUTE_KINDS.map(([, icon]) => icon).filter(icon => html.includes(icon) || (icon === '🚋' && html.includes('🚊')));
  const iconsHtml = icons.length ? `<span class="exit-more-transport-icons" aria-hidden="true">${icons.join('')}</span>` : '';
  // Усі маршрути під катом зараз не ходять — кнопка бліда (Linka, 2026-12-26). Номер того, що ходить, —
  // chip() без data-toast, того, що не ходить, — idleChip() з ним (routeGroups)
  const idle = html.includes('exit-routes-idle') && !html.includes('class="exit-route-chip">');
  return `<span class="exit-more-transport${icons.length ? ' has-icons' : ''}${idle ? ' is-idle' : ''}">`
    + `<button type="button" class="exit-more-transport-toggle" aria-expanded="false" aria-label="${label}"><span class="exit-more-transport-label">${label}</span>${iconsHtml}`
    + `<svg class="station-connections-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`
    + `<span class="exit-more-transport-panel">${html}</span></span>`;
}

/**
 * Зупинки без прив'язки до виходу (у виходів станції немає координат:
 * Майдан, Дніпро) — окремим рядком без номера наприкінці панелі, під катом «Транспорт ⌄».
 */
export function renderUnlinkedStops(s, now = appNow()) {
  if (!getPref('showGroundTransport')) return '';
  const stops = _visibleStops(s.connections?.stops?.filter(st => st.exit == null));
  // Як і біля виходів — під катом «Транспорт ⌄» (Linka, 2026-12-21: на Хрещатику був відкритий)
  return stops.length
    ? `<div class="pos-numbered-exit-row"><span class="pos-numbered-exit-num" style="visibility:hidden" aria-hidden="true">1</span>${_moreTransport(_stopsHtml(stops, _idleAt(s, now)), 'транспорт')}</div>`
    : '';
}

/** 213 → «215&nbsp;м», 4130 → «4,1&nbsp;км». */
function fmtWalk(m) {
  if (m >= 1000) return `${(Math.round(m / 100) / 10).toString().replace('.', ',')}&nbsp;км`;
  return `${Math.max(5, Math.round(m / 5) * 5)}&nbsp;м`;
}

const HUB_ICON = { railway: '🚉', bus: '🚌' };

/** Плашки однієї пересадки: назва, «виходи 5 і 6» (лише коли виходів кілька),
 *  відстань (округлена до 5 м). note — підказка на тап по рядку. */
function connectionPills(label, conn) {
  const pills = [['name', label]];
  const exits = conn?.exits ?? [];
  if (exits.length > 1) {
    pills.push(['exits', `виходи&nbsp;${exits.slice(0, -1).join(', ')} і&nbsp;${exits.at(-1)}`]);
  }
  if (Number.isFinite(conn?.distance_m)) pills.push(['dist', fmtWalk(conn.distance_m)]);
  const note = conn?.note ? ` data-note="${escapeHtml(conn.note)}"` : '';
  const html = pills.map(([col, t]) => `<span class="station-connection station-connection-${col}">${t}</span>`).join('');
  return `<div class="station-connection-row"${note}>${html}</div>`;
}

/** Плашки пересадок для шапки станції: кільцева електричка, фунікулер, вокзали, автостанції.
 *  Коли пересадок більше однієї — згорнуто під сірим написом «Пересадки ⌄» (тап розгортає). */
export function renderStationConnections(s) {
  const c = s.connections;
  if (!c) return '';
  const items = [];
  if (c.city_train) items.push(connectionPills('🚆 Кільцева електричка', c.city_train));
  if (c.funicular)  items.push(connectionPills('🚡 Фунікулер', c.funicular));
  for (const hub of c.hubs ?? []) items.push(connectionPills(`${HUB_ICON[hub.kind] ?? ''} ${escapeHtml(hub.name)}`, hub));
  if (!items.length) return '';
  const grid = `<div class="station-connections">${items.join('')}</div>`;
  if (items.length === 1) return grid;
  return `<div class="station-connections-wrap" id="stationConnectionsWrap">`
    + `<button type="button" class="station-connections-toggle" aria-expanded="false">`
    + `Пересадки<svg class="station-connections-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`
    + `<div class="station-connections-panel">${grid}</div></div>`;
}

// ══ ГОДИНИ РОБОТИ ТА ІНТЕРВАЛИ ══

/** 375 с → «6&nbsp;хв&nbsp;15&nbsp;сек», 360 с → «6&nbsp;хв». */
function fmtExact(sec) {
  const m = Math.floor(sec / 60), r = sec % 60;
  if (!m) return `${r}&nbsp;сек`;
  return r ? `${m}&nbsp;хв&nbsp;${r}&nbsp;сек` : `${m}&nbsp;хв`;
}

/** [270, 480] с → «4 хв 30 сек – 8 хв» (точні значення, без округлення). */
function fmtInterval([lo, hi]) {
  return lo === hi ? fmtExact(lo) : `${fmtExact(lo)} – ${fmtExact(hi)}`;
}

/** Поточний інтервал (пара секунд [мін, макс]) у бік кінцевої або null.
 *  Таблиці міста — з 06:00 до 24:00, а поїзди ходять з ~05:40 до ~00:10: поза
 *  таблицею беремо найближчий період (ранок — перший, після півночі — останній). */
function currentInterval(line, terminal, now) {
  return intervalAt(state.lineIntervals?.[line], terminal, now);
}

/** Інтервал у кожен бік на час першого поїзда найближчого ранку (для ночі). */
function morningIntervals(s, now) {
  const morning = new Date(now);
  if (now.getHours() >= 12) morning.setDate(morning.getDate() + 1);
  return activeTrains(s, now)
    .map(([terminal, t]) => {
      const [h, m] = t.first.split(':').map(Number);
      const at = new Date(morning);
      at.setHours(h, m, 0, 0);
      return [terminal, currentInterval(s.line, terminal, at)];
    })
    .filter(([, iv]) => iv);
}

/** Назви станцій у родовому відмінку: «у бік Арсенальної». */
export const STATION_GEN = {
  'R.Akademmistechko': 'Академмістечка', 'R.Zhytomyrska': 'Житомирської', 'R.Sviatoshyn': 'Святошина',
  'R.Nyvky': 'Нивок', 'R.Beresteiska': 'Берестейської', 'R.Shuliavska': 'Шулявської',
  'R.Politekhnychnyi_instytut': 'Політехнічного інституту', 'R.Vokzalna': 'Вокзальної',
  'R.Universytet': 'Університету', 'R.Teatralna': 'Театральної', 'R.Khreshchatyk': 'Хрещатика',
  'R.Arsenalna': 'Арсенальної', 'R.Dnipro': 'Дніпра', 'R.Hidropark': 'Гідропарку',
  'R.Livoberezhna': 'Лівобережної', 'R.Darnytsia': 'Дарниці', 'R.Chernihivska': 'Чернігівської',
  'R.Lisova': 'Лісової',
  'B.Heroiv_Dnipra': 'Героїв Дніпра', 'B.Minska': 'Мінської', 'B.Obolon': 'Оболоні',
  'B.Pochaina': 'Почайни', 'B.Tarasa_Shevchenko': 'Тараса Шевченка',
  'B.Kontraktova_ploshcha': 'Контрактової площі', 'B.Poshtova_ploshcha': 'Поштової площі',
  'B.Maidan_Nezalezhnosti': 'Майдану Незалежності', 'B.Ploshcha_Ukrainskikh_heroiv': 'Площі Українських Героїв',
  'B.Olimpiiska': 'Олімпійської', 'B.Palats_Ukraina': 'Палацу „Україна“', 'B.Lybidska': 'Либідської',
  'B.Demiivska': 'Деміївської', 'B.Holosiivska': 'Голосіївської', 'B.Vasylkivska': 'Васильківської',
  'B.Vystavkovyi_tsentr': 'Виставкового центру', 'B.Ipodrom': 'Іподрому', 'B.Teremky': 'Теремків',
  'G.Syrets': 'Сирця', 'G.Dorohozhychi': 'Дорогожичів', 'G.Lukianivska': 'Лукʼянівської',
  'G.Zoloti_vorota': 'Золотих воріт', 'G.Palats_sportu': 'Палацу спорту', 'G.Klovska': 'Кловської',
  'G.Pecherska': 'Печерської', 'G.Zvirynetska': 'Звіринецької', 'G.Vydubychi': 'Видубичів',
  'G.Slavutych': 'Славутича', 'G.Osokorky': 'Осокорків', 'G.Pozniaky': 'Позняків',
  'G.Kharkivska': 'Харківської', 'G.Vyrlytsia': 'Вирлиці', 'G.Boryspilska': 'Бориспільської',
  'G.Chervonyi_khutir': 'Червоного Хутора',
};

const normName = n => String(n).replace(/&nbsp;/g, ' ').toLowerCase();

/** Наступна станція від s у бік кінцевої terminal (за порядком станцій лінії в даних). */
function nextStationToward(s, terminal) {
  const line = Object.values(state.stationsData || {}).filter(x => x.line === s.line);
  const i = line.findIndex(x => x.slug === s.slug);
  const t = line.findIndex(x => normName(x.name) === normName(terminal));
  if (i < 0 || t < 0 || i === t) return null;
  return line[i + Math.sign(t - i)] || null;
}

/** Напрямки руху з розкладу, крім тих, де наступна станція за розривом руху
 *  (service_breaks) або закрита через тривогу: там потяги зараз не їдуть.
 *  Дані в stations.json лишаються. */
function activeTrains(s, now) {
  return Object.entries(s.schedule?.trains || {}).filter(([terminal]) => {
    const next = nextStationToward(s, terminal);
    if (!next) return true;
    const alert = alertClosureFor(next);
    if (alert && isAlertLineInService(alert, now)) return false;
    return !(state.serviceBreaks || []).some(b => b.between?.includes(s.slug) && b.between?.includes(next.slug));
  });
}

/** «у бік Арсенальної» — напрямок за наступною станцією. */
function directionLabel(s, terminal) {
  const next = nextStationToward(s, terminal);
  const name = next ? (STATION_GEN[next.slug] || next.name) : terminal;
  return `у бік ${name.replace(/ /g, '&nbsp;')}`;
}

/**
 * Вміст панелі годинника (кнопка біля серця) за київським часом:
 * «закрита, відкриється о …», якщо вхід зараз закритий; години роботи — залежно
 * від налаштування; інтервал у кожен бік на поточну годину.
 */
/** Чи є що показувати в панелі годинника зараз (за налаштуваннями й часом). */
export function hasStationClock(s) {
  return !!s?.schedule && renderStationClock(s) !== '';
}

export function renderStationClock(s, now = appNow()) {
  const sch = s.schedule;
  if (!sch) return '';
  // Станція не працює — поїзди не зупиняються, інтервалу немає
  if (isStationOutOfService(s)) return '<span class="clock-pill">Інтервал руху: <span class="clock-interval">—</span></span>';
  const nowMin = dayMinutes(`${now.getHours()}:${now.getMinutes()}`);
  const open   = dayMinutes(sch.open);
  const close  = dayMinutes(sch.close);
  const lines  = [];

  const hoursMode = getPref('stationHours');
  if (hoursMode !== 'never') {
    if (nowMin < open || nowMin >= close) {
      // Під час тривоги підземна станція відчинена як укриття (наземні тоді взагалі не працюють — вище)
      lines.push(`<span class="clock-pill">${currentAlertLevel() ? 'Станція працює як укриття, метро відкриється' : 'Станція закрита, відкриється'}` +
        ` о <span class="clock-time">${sch.open}</span></span>`);
    } else if (hoursMode === 'always' || close - nowMin <= 120 || nowMin - open < 120) {
      // 'soon': перші дві години після відкриття та останні дві до закриття
      lines.push(`<span class="clock-pill">Вхід <span class="clock-time">${sch.open}–${sch.close}</span></span>`);
    }
  }

  const trains = activeTrains(s, now);
  let ivs = !getPref('showIntervals') ? [] : trains
    .filter(([, t]) => nowMin >= dayMinutes(t.first) && nowMin <= dayMinutes(t.last))
    .map(([terminal]) => [terminal, currentInterval(s.line, terminal, now)])
    .filter(([, iv]) => iv);

  // Уночі (жоден поїзд уже або ще не ходить) — інтервал після відкриття
  let title = 'Інтервал руху';
  const isNight = trains.length && trains.every(([, t]) => nowMin < dayMinutes(t.first) || nowMin > dayMinutes(t.last));
  if (!ivs.length && isNight && getPref('showIntervals')) {
    ivs = morningIntervals(s, now);
    title = 'Інтервал руху після відкриття';
  }

  // Однакові інтервали в обидва боки — один рядок без назв напрямків
  const [x, y] = ivs;
  if (ivs.length === 2 && x[1][0] === y[1][0] && x[1][1] === y[1][1]) {
    lines.push(`<span class="clock-pill">${title}: <span class="clock-interval">${fmtInterval(x[1])}</span></span>`);
  } else if (ivs.length) {
    // Два напрямки — одна пілюля-блок з заголовком і рядком на кожен бік
    lines.push(`<span class="clock-pill clock-pill-multi"><span>${title}</span>` +
      ivs.map(([terminal, iv]) => `<span>${directionLabel(s, terminal)}: ` +
        `<span class="clock-interval">${fmtInterval(iv)}</span></span>`).join('') + '</span>');
  }

  if (!lines.length && getPref('showIntervals'))
    lines.push('<span class="clock-pill">Немає даних про інтервал на цю годину</span>');
  return lines.join('');
}

// ══ РЕНДЕР ПОЗИЦІЙ ══

function generatePills(wStr, dStr, color) {
  const wArr   = String(wStr).split(',').map(s => s.trim());
  const dArr   = String(dStr).split(',').map(s => s.trim());
  const blocks = [];
  const count  = Math.max(wArr.length, dArr.length);
  for (let i = 0; i < count; i++) {
    blocks.push(
      `${pill('вагон', wArr[i] || wArr[0], color)}\n${pill('двері', dArr[i] || dArr[0], color)}`
    );
  }
  return blocks.join('<span class="pos-multi-sep" style="margin: 0 6px;">·</span>');
}

function favTargetHtml(wStr, dStr, color, posId) {
  // Клавіатура: Tab — до пілюль, Enter — у Вибране (як довгий дотик), stationEvents.js
  return `<div class="fav-tap-target" role="button" tabindex="0"
               aria-label="вагон ${escapeHtml(wStr)}, двері ${escapeHtml(dStr)}, додати у вибране"
               data-pos="${escapeHtml(posId)}"
               data-wagon="${escapeHtml(wStr)}"
               data-doors="${escapeHtml(dStr)}"
               style="display:flex;gap:6px;align-items:center;">
    ${generatePills(wStr, dStr, color)}
  </div>`;
}

function groupPositions(positions) {
  const grouped = [];
  const map = new Map();

  positions.forEach(p => {
    if (p.closed) return;
    const key = `${String(p.wagon).trim()}:${String(p.doors).trim()}`;
    if (!map.has(key)) {
      const item = {
        ...p,
        isEscalator: !!p.isEscalator,
        isStairs: !!p.isStairs,
        isLift: !!p.isLift,
        isHoist: !!p.isHoist,
      };
      map.set(key, item);
      grouped.push(item);
    } else {
      const existing = map.get(key);
      if (p.isEscalator) existing.isEscalator = true;
      if (p.isStairs) existing.isStairs = true;
      if (p.isLift) existing.isLift = true;
      if (p.isHoist) existing.isHoist = true;
      if (p._edited) {
        existing._edited = true;
        existing._slug = p._slug;
        existing._posIdx = p._posIdx;
      }
    }
  });

  return grouped;
}

/** Спецпідйомники показуємо лише в режимі «ліфти та спецпідйомники». */
const showHoists = withHoists;

function renderIcons(p, exit = null) {
  let iconsHtml = '';
  const accMode = getPref('accessibility');
  const exitNumbers = exit?.exit_numbers ?? exit?.numbered_exits;

  // Значок ескалатора / сходів — лише коли в налаштуваннях увімкнено «Спецпідйомник
  // теж підходить» (Linka 2026-12-24). Значок поки один і той самий: різниться
  // тільки підпис (isStairs — там, де від платформи ведуть сходи)
  if ((p.isEscalator || p.isStairs) && showHoists()) {
    const stairs = !p.isEscalator;
    iconsHtml += `<span class="pos-lift-mark pos-escalator-mark" role="img" aria-label="${stairs ? 'Сходи' : 'Ескалатор'}" data-toast="${stairs ? 'сходи' : 'ескалатор'}">${Icons.escalator}</span>`;
  }

  if (p.isHoist) {
    if (showHoists()) {
      const toast = escapeHtml(hoistToastText(accessExitNums(exitNumbers)));
      iconsHtml += `<span class="pos-lift-mark pos-hoist-mark" role="img" aria-label="Спецпідйомник" data-toast="${toast}">${Icons.hoist}</span>`;
    }
  } else if (p.isLift && accMode !== 'none') {
    // Без відомих виходів підказку обирає тап: «ліфт» чи «ліфт, далі — сходи» (stationEvents.js)
    const nums = accessExitNums(exitNumbers, 'lift');
    const toast = nums.length ? ` data-toast="${escapeHtml(liftToastText(null, nums))}"` : '';
    iconsHtml += `<span class="pos-lift-mark pos-elevator-mark" role="img" aria-label="Ліфт"${toast}>${Icons.elevator}</span>`;
  }

  if (!iconsHtml) return '';
  return `<div class="pos-lift-marks-wrap">${iconsHtml}</div>`;
}

/**
 * Постійний ключ рядка позиції для даних режиму розробника (нотатки,
 * підтвердження, фото). Похідний від id першої позиції рядка
 * (positionId, data/positions.js), тож не зсувається й не губиться, коли в
 * даних з'являються інші виходи чи перейменовують напрямок. Хеш — щоб ключ був
 * коротким і безпечним для id елементів, назв файлів фото й полів Firestore.
 * Старі ключі (хеш від «напрямок|id виходу|номер») переводить devmode.js.
 */
export function devRowKey(positionKey) {
  if (!positionKey) return '';
  let h = 0x811c9dc5;
  for (let i = 0; i < positionKey.length; i++) {
    h ^= positionKey.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return 'k' + (h >>> 0).toString(36);
}

const rowKeyAttr = p => {
  const key = devRowKey(p?._key);
  return key ? ` data-row-key="${key}"` : '';
};

/** Рядок веде до ліфта, а доступність увімкнена — м'яка смуга позаду (liftExits.js). */
const liftRowCls = ps => highlightLifts() && ps.some(isLiftPos) ? ' position-row-acc' : '';

function renderPositions(positions, color, multiRow, exit = null) {
  const grouped = groupPositions(positions);
  if (!grouped.length) return '';
  // Вестибюль рядка — щоб картка з пошуку адреси знайшла потрібний вихід (exitFocus.js)
  const exitAttr = exit?.id != null ? ` data-exit-id="${escapeHtml(String(exit.id))}"` : '';

  if (grouped.length === 1) {
    const p          = grouped[0];
    const isMulti    = String(p.wagon).includes(',');
    const edited     = p._edited
      ? `<span class="pos-edited-mark" data-slug="${p._slug}" data-idx="${p._posIdx}">${Icons.pencil}</span>`
      : '';
    const icons      = renderIcons(p, exit);
    const hasSpecial = !!icons;

    return `<div class="position-row ${isMulti ? 'position-row-multi' : ''} ${hasSpecial ? 'position-row-lift' : ''}${liftRowCls([p])}"${rowKeyAttr(p)}${exitAttr}>
      ${edited}${favTargetHtml(p.wagon, p.doors, color, positionId(p))}${icons}
    </div>`;
  }

  if (multiRow) {
    const editedPos = grouped.find(p => p._edited);
    const edited    = editedPos
      ? `<span class="pos-edited-mark" data-slug="${editedPos._slug}" data-idx="${editedPos._posIdx}">${Icons.pencil}</span>`
      : '';
    const spacer  = editedPos ? `<span class="pos-edited-spacer"></span>` : '';
    const targets = grouped.map((p, i) => {
      const icons = renderIcons(p, exit);
      return `${i > 0 ? '<span class="pos-multi-sep">·</span>' : ''}${favTargetHtml(p.wagon, p.doors, color, positionId(p))}${icons}`;
    }).join('');

    return `<div class="position-row position-row-multi${liftRowCls(grouped)}"${rowKeyAttr(grouped[0])}${exitAttr}>${edited}${targets}${spacer}</div>`;
  }

  return grouped.map(p => {
    const isMulti    = String(p.wagon).includes(',');
    const icons      = renderIcons(p, exit);
    const hasSpecial = !!icons;

    return `<div class="position-row ${isMulti ? 'position-row-multi' : ''} ${hasSpecial ? 'position-row-lift' : ''}${liftRowCls([p])}"${rowKeyAttr(p)}${exitAttr}>
      ${favTargetHtml(p.wagon, p.doors, color, positionId(p))}${icons}
    </div>`;
  }).join('');
}






function renderExitLabel(exit) {
  if (!exit.label) return '';
  const edited = exit._labelEdited
    ? `<span class="pos-edited-mark label-pencil" data-slug="${exit._slug}">${Icons.pencil}</span>`
    : '';
  return `<div class="exit-label nav-label" data-name="${richText(exit.label)}"${navTargetAttr(exit.transfer_to || exit.link_to)}>
    <div style="position:relative;display:inline-flex;align-items:center;justify-content:center;">
      ${formatLabel(exit)}${edited}
    </div>
  </div>`;
}

// Закритий вестибюль (stations.json: vestibule_closed) — заглушка замість підпису й пілюль
function renderClosedVestibule(exit, positions, color) {
  // Пілюлі лише контуром — видно, де був вихід, але ним не скористатися
  const ghosts = groupPositions(positions).map(p =>
    `<div class="vestibule-ghost-row" aria-hidden="true">${generatePills(p.wagon, p.doors, color)}</div>`
  ).join('');
  return `<div class="vestibule-closed" data-exit-id="${exit.id}">
    <div class="vestibule-closed-title">Цей вестибюль не працює</div>
    ${ghosts}
    <button type="button" class="vestibule-reopen-btn">повідомити про відновлення роботи</button>
  </div>`;
}

// ══ РЕНДЕР НАПРЯМКІВ ══

/** Напрямок від станції по той бік розриву руху (service_breaks) — тимчасово ховаємо. */
function isCutOffDirection(s, dir) {
  return !!dir.from_slug && (state.serviceBreaks || []).some(b =>
    b.between?.includes(s.slug) && b.between?.includes(dir.from_slug) && s.slug !== dir.from_slug);
}

/**
 * Рядок одразу під назвою станції: ліфт, ескалатор, сходи. Лише з увімкненим
 * «Потрібен ліфт», інакше нічого не пишемо (Linka 2026-12-24).
 */
export function renderStationAccess(s) {
  if (!highlightLifts() || isStationOutOfService(s)) return '';
  const text = stationAccessText(s, withHoists());
  return text ? `<div class="station-access-line">${text}</div>` : '';
}

export function renderDirections(s, color) {
  const isKhreshchatyk = s.slug === 'R.Khreshchatyk';


  if (isKhreshchatyk) {
    const mainDirs = s.directions.filter(d => d.from !== '__long_transfer__');
    const longDir  = s.directions.find(d => d.from === '__long_transfer__');

    const mainHtml = mainDirs.map(dir => {
      const exitsHtml = dir.exits.map(exit => {
        const visiblePos = exit.positions?.filter(p => !p.closed) || [];
        if (!visiblePos.length) return '';
        return `${renderExitLabel(exit)}${renderPositions(visiblePos, color, true, exit)}`;
      }).join('');

      if (!exitsHtml) return '';
      return `<div class="direction-block">
        <div class="direction-label nav-label" data-name="${richText(dir.from)}"${navTargetAttr(dir.from_slug)}>${formatDirLabel(dir.from)}</div>
        ${exitsHtml}
      </div>`;
    }).join('');

    let longHtml = '';
    if (longDir) {
      const rows = longDir.exits.map(exit => {
        const visiblePos = exit.positions?.filter(p => !p.closed) || [];
        if (!visiblePos.length) return '';
        const posRows = visiblePos.map(p =>
          `<div class="long-transfer-pos-row">${pill('вагон', p.wagon, color)}${pill('двері', p.doors, color)}</div>`
        ).join('');
        const edited = exit._labelEdited
          ? `<span class="pos-edited-mark" data-slug="${exit._slug}">${Icons.pencil}</span>`
          : '';
        return `<div class="long-transfer-exit">
          <div class="long-transfer-exit-label" style="position:relative;">${edited}${richText(exit.label)}</div>
          ${posRows}
        </div>`;
      }).filter(Boolean).join('');

      if (rows) {
        longHtml = `<div class="long-transfer-block">
          <div class="long-transfer-title">
            <span class="transfer-label">
              <span class="transfer-line" style="background:${lineTextColor(LINE_COLOR['blue'])}"></span>
              <span class="transfer-text">довгий&nbsp;перехід на&nbsp;Майдан&nbsp;Незалежності</span>
              <span class="transfer-line" style="background:${lineTextColor(LINE_COLOR['blue'])}"></span>
            </span>
          </div>
          ${rows}
        </div>`;
      }
    }

    return mainHtml + longHtml;
  }

  // Кінцева — окремий блок «кінцева» одразу під назвою станції, як «вихід праворуч»
  const isTerminal = s.directions.some(d => d.from.trim().toLowerCase() === 'кінцева');
  const terminalBlock = isTerminal
    ? `<div class="direction-block direction-exit-right" style="margin-bottom:10px;">
        <div class="direction-label" style="margin:0;">кінцева</div>
      </div>`
    : '';

  return terminalBlock + s.directions.map((dir, dirIdx) => {
    if (isCutOffDirection(s, dir)) return ''; // звідти потяги зараз не приїжджають
    const fromLower = dir.from.trim().toLowerCase();

    const exitsHtml = dir.exits?.map(exit => {
      const visiblePos = exit.positions?.filter(p => !p.closed) || [];
      if (!visiblePos.length) return '';
      if (isVestibuleClosed(s.slug, exit)) return renderClosedVestibule(exit, visiblePos, color);
      const undo = isVestibuleReopened(s.slug, exit)
        ? `<div class="vestibule-undo"><button type="button" class="vestibule-undo-btn" data-exit-id="${exit.id}">скасувати відкриття</button></div>`
        : '';
      return `${renderExitLabel(exit)}${undo}${renderPositions(visiblePos, color, false, exit)}`;
    }).join('') || '';

    // Кінцева з from_slug — підписуємо попередню станцію, як на інших станціях
    const prevStation = fromLower === 'кінцева' && state.stationsData?.[dir.from_slug];
    if (prevStation && exitsHtml) {
      return `<div class="direction-block">
      <div class="direction-label nav-label" data-name="${richText(dir.from)}"${navTargetAttr(dir.from_slug)}>${formatDirLabel(`попередня ${prevStation.name}`)}</div>
      ${exitsHtml}
    </div>`;
    }

    // Кінцева без from_slug — заголовок уже вгорі, тут лише позиції
    if (fromLower === 'кінцева') {
      return exitsHtml ? `<div class="direction-block">${exitsHtml}</div>` : '';
    }

    if (fromLower === 'вихід праворуч') {
      // Відступ знизу, якщо під заголовком є позиції — свої чи наступного напрямку
      const hasBelow = dir.exits?.length || dirIdx < s.directions.length - 1;
      const headerBlock = `<div class="direction-block direction-exit-right" style="${hasBelow ? 'margin-bottom:10px;' : ''}">
        <div class="direction-label" style="margin:0;">${fromLower}</div>
      </div>`;

      if (!dir.exits?.length || !exitsHtml) {
        return headerBlock;
      }

      const positionsBlock = `<div class="direction-block">${exitsHtml}</div>`;
      return headerBlock + positionsBlock;
    }

    if (!exitsHtml) return '';

    return `<div class="direction-block">
      <div class="direction-label nav-label" data-name="${richText(dir.from)}"${navTargetAttr(dir.from_slug)}>${formatDirLabel(dir.from)}</div>
      ${exitsHtml}
    </div>`;
  }).join('');
}

export function applyFavPillStyles(container, lineColor, isFaved) {
  container.querySelectorAll('.pos-pill').forEach(p => {
    p.style.background = isFaved ? lineTextColor(lineColor) : '';
    const num = p.querySelector('.pos-pill-num');
    const lbl = p.querySelector('.pos-pill-label');
    if (num) num.style.color = isFaved ? 'var(--bg)' : lineTextColor(lineColor);
    if (lbl) lbl.style.color = isFaved ? 'var(--bg)' : '';
  });
}

/**
 * Розшифровує posIdx (порядковий номер .position-row у відрендереному DOM —
 * саме так attachDevModeUI() у devmode.js нумерує позиції) у людський опис:
 * напрямок, підпис виходу, вагон/двері. Потрібно, бо posIdx сам по собі —
 * лише індекс, він нічого не каже про те, ЯКА це позиція.
 *
 * Рендерить renderDirections() у відв'язаний від документа контейнер і йде
 * по тих самих .direction-label/.exit-label/.position-row в порядку DOM —
 * тобто гарантовано той самий порядок, що й при реальному відкритті станції.
 *
 * Застереження: колишнє налаштування «Приховати виходи без ліфтів» могло
 * змінювати порядок рядків у старих нотатках — це успадкована особливість
 * самої системи posIdx, а не щось, що можна виправити тут.
 *
 * @param {object} s     — об'єкт станції зі state.stationsData
 * @param {string} color — колір лінії (для рендеру пігулок, на сам опис не впливає)
 * key — стабільний ключ рядка (devRowKey), під яким тепер зберігаються дані розробника;
 * posIdx лишається для переведення старих записів.
 *
 * @returns {Array<{posIdx:number, key:string, dirFrom:string, exitLabel:string, wagonDoors:string}>}
 */
export function getPositionDescriptorsForStation(s, color) {
  const wrap = document.createElement('div');
  wrap.innerHTML = renderDirections(s, color || '#888888');

  const descriptors = [];
  let currentDir  = '';
  let currentExit = '';

  wrap.querySelectorAll('.direction-label, .exit-label, .position-row').forEach(el => {
    if (el.classList.contains('direction-label')) {
      currentDir  = el.dataset.name || el.textContent.trim();
      currentExit = '';
      return;
    }
    if (el.classList.contains('exit-label')) {
      currentExit = el.dataset.name || el.textContent.trim();
      return;
    }
    // .position-row
    const wagonDoors = Array.from(el.querySelectorAll('.fav-tap-target'))
      .map(t => `${t.dataset.wagon}/${t.dataset.doors}`)
      .join(' · ');
    descriptors.push({
      posIdx: descriptors.length,
      key:    el.dataset.rowKey || String(descriptors.length),
      dirFrom: currentDir,
      exitLabel: currentExit,
      wagonDoors,
    });
  });

  return descriptors;
}