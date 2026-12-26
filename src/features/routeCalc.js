// ══ МАРШРУТ: скільки їхати від станції А до станції Б ══
// Шторка «Маршрут». Відкривається кнопкою в шапці картки станції (ця станція —
// кінцева, початкову людина обирає) або кнопкою в пошуку. Можна вибрати вихід
// на кінцевій — тоді час точніший і видно, в який вагон сідати.
// Рахунок — domain/travelTime.js. У режимі розробника внизу секундомір.

import { state }                from '../core/state.js';
import { Storage, STORAGE_KEYS } from '../core/storage.js';
import { appNow }               from '../core/clock.js';
import { showSheet, hideSheet, registerSheetRestore } from '../ui/sheetNav.js';
import { initKinematicSwipe }   from '../ui/swipe.js';
import { lineTextColor, pill }  from '../ui/components.js';
import { escapeHtml, richText } from '../ui/html.js';
import { stationColor, isStationClosed, isVestibuleClosed } from '../domain/vestibules.js';
import { planTrip, streetExits, exitGroups, fmtMin, tripDistances, sumDistances, distanceLines, onlyFirstGone, lineNeighbours, untilFirstTrain } from '../domain/travelTime.js';
import { alertClosureFor, bridgesMayClose, isAlertLineInService } from '../domain/airAlert.js';
import { STATION_GEN }          from '../sheets/renderStation.js';
import { bus }                  from '../core/eventBus.js';
import { matchStations, fuzzyMatchStations, stationItemHtml } from './search.js';
import { isDevMode }            from './devFlags.js';
import { LINE_COLOR }           from '../core/constants.js';
import { FAR_M, FAR_TEXT, OTHER_BANK, groundStopsData, matchStops, stopsPending } from './stopSearch.js';
import { getPref }              from '../core/prefs.js';
import { showIconLabelToast }   from '../ui/iconToast.js';
import { groundOptions, groundOptionsFrom, groundBridges, bridgeAt, WAIT_MAX_S } from '../domain/groundTrip.js';
import { openExitFor } from '../domain/openExits.js';
import { pointBank, stationBank } from '../domain/banks.js';
import { highlightLifts, isLiftPos, liftOnlyExits, noLiftAccessText } from './liftExits.js';
import { sheetTabsHtml, bindSheetTabs } from '../ui/sheetTabs.js';
import { rememberRoute } from './recent.js';
import { addressDestinations, addressDestinationsWhy } from './addressSearch.js';

/**
 * via — третя точка: «заїхати по дорозі» (Linka, 2026-12-15; більше трьох точок не даємо).
 * @type {{ from:string|null, via:string|null, viaOn:boolean, to:string|null, exit:string|null, pick:'from'|'via'|'to'|null, exitOpen:boolean, moreOpen:boolean }}
 */
/** @type {any} */
const route = { whenAuto: null, nowPinned: false, from: null, via: null, viaOn: false, to: null, exit: null, pick: null, exitOpen: false, moreOpen: false, toStop: null, fromStop: null, toNearest: false, stopsOn: true, when: null, toAddr: null };

/** Адреса «куди» (Linka 2026-12-23): метро до станції з найближчим виходом, далі пішки. */
/** @typedef {{ label:string, house:string, district?:string, note:string, other?:boolean, slug:string, num:string, m:number }} AddrDest */

/** Яке поле обрати наступним: перше незаповнене. */
const _nextPick = () => !route.from && route.fromStop == null ? 'from' : route.viaOn && !route.via ? 'via'
  : !route.to && route.toStop == null && !route.toNearest ? 'to' : null;
/** Прокрутка шторки, коли з неї пішли на картку станції. */
let _scrollBack = 0;
/** Маршрут уже відкривали — вкладка повертає його, а не починає заново. */
let _opened = false;

let sheet = null;
/** Модуль підтвердження часу (лише режим розробника), завантажується раз. */
/** @type {any} */
let _tc = null;
let _vpCleanup = null;

const $body = () => sheet?.querySelector('#routeBody');
const _st   = slug => state.stationsData?.[slug] || null;
const _gen  = slug => STATION_GEN[slug] || _st(slug)?.name || '';

/** Скільки ще триватиме тривога, невідомо: зважаємо на неї, лише якщо виїзд протягом години. */
const ALERT_AHEAD_MS = 60 * 60 * 1000;
const _alertCounts = () => Math.abs(_planNow().getTime() - appNow().getTime()) <= ALERT_AHEAD_MS;

/**
 * Правило тривоги, що закриває станцію для поїздки, або null. Поїздку на інший час (обраний
 * чи ранковий, коли метро вночі не ходить) теперішня тривога не змінює.
 */
function _alertRule(s) {
  const r = alertClosureFor(s);
  return r && _alertCounts() && isAlertLineInService(r, _planNow()) ? r : null;
}
/** Станція не приймає пасажирів: закрита за даними або під час тривоги. */
const _outOfService = s => isStationClosed(s) || !!_alertRule(s);

// ── «коли»: «Зараз» або «Обрати час» + будні / вихідні (Linka 2026-12-18; дата не потрібна) ──

/** Чи вихідний за розкладом метро (після півночі до 03:00 — ще попередній день, як у intervals.js). */
const _isWeekendAt = d => { const day = (d.getDay() + (d.getHours() < 3 ? 6 : 0)) % 7; return day === 0 || day === 6; };

/**
 * Момент, від якого рахуємо маршрут: зараз або обраний час найближчого дня
 * потрібного типу (будні / вихідні).
 */
function _planNow() {
  if (_isAutoWhen()) return new Date(route.whenAuto.at);
  const real = appNow();
  const w = route.when;
  if (!w) return real;
  for (let add = 0; add < 7; add++) {
    const d = new Date(real);
    d.setDate(d.getDate() + add);
    d.setHours(w.h, w.m, 0, 0);
    if (_isWeekendAt(d) === w.weekend) return d;
  }
  return real;
}

/**
 * Метро вже/ще зачинене (Linka 2026-12-20): «коли» сам перемикається на «Обрати час»
 * з часом першого поїзда зі станції посадки, а рядок «Перший поїзд…» — одразу під часом.
 * Так само з першим рейсом наземного транспорту.
 * route.whenAuto — { h, m, weekend, at, note, slug, points, step }, поки route.when збігається з
 * ним: at — цей момент (мс), points — для яких точок маршруту; route.nowPinned — людина сама
 * натиснула «Зараз», тоді не перемикаємо.
 */
const _isAutoWhen = () => !!(route.when && route.whenAuto
  && ['h', 'm', 'weekend'].every(k => route.when[k] === route.whenAuto[k]));

/**
 * Чи можна перемкнути «коли» самим. Перемкнути ще раз буває треба: уранці метро вже ходить, а
 * автобус — ще ні (або навпаки); step — щоб не ходити по колу.
 */
const _canAutoWhen = () => !route.nowPinned && (!route.when || (_isAutoWhen() && route.whenAuto.step < 5));

const _pointsKey = () => [route.from, route.viaOn && route.via, route.to, route.fromStop, route.toStop, route.toNearest].join('|');

/** «коли» — момент d, під часом — рядок note (slug — станція, про яку він). */
function _setAutoWhen(d, note, slug = null) {
  const when = { h: d.getHours(), m: d.getMinutes(), weekend: _isWeekendAt(d) };
  const at = new Date(d).setSeconds(0, 0);
  if (_isAutoWhen() && route.whenAuto.at === at) return false;
  route.whenAuto = { ...when, at, note, slug, points: _pointsKey(), step: _isAutoWhen() ? route.whenAuto.step + 1 : 1 };
  route.when = when;
  return true;
}

/** Точки маршруту змінилися або перемкнутий час уже минув (аркуш лишили відкритим) — він більше не діє. */
function _dropOldAutoWhen() {
  const w = route.whenAuto;
  if (!w || (w.points === _pointsKey() && w.at + 60000 > appNow().getTime())) return;
  if (_isAutoWhen()) route.when = null;
  route.whenAuto = null;
}

const FIRST_TRAIN_RE = /Перший поїзд від станції .+? о (\d{1,2}):(\d{2})/;

/**
 * Якщо зараз поїзди зі станції посадки не ходять — ставить ранковий час. true, якщо поставив.
 * @param {any[]} legs
 * @param {number|null} [lead] — спершу наземним транспортом чи пішки: стільки секунд до станції,
 *   а поїзди вже чи ще не ходитимуть, коли туди доберемось
 */
function _autoMorning(legs, lead = null) {
  if (!_canAutoWhen()) return false;
  // Станція посадки — перше очікування поїзда; поїзди з неї вже/ще не ходять,
  // якщо є рядок «Перший поїзд…» або «…пішов о…» (перші 30 хв після останнього, Linka 2026-12-20)
  const wait = legs[0]?.steps?.find(st => st.kind === 'wait');
  const s = wait && _st(wait.slug);
  if (!s) return false;
  const mine = (legs[0].notes || []).find(n => n.includes(`від станції ${s.name} `)
    && (lead != null || FIRST_TRAIN_RE.test(n) || n.includes(' пішов о ')));
  if (!mine) return false;
  const first = s.schedule?.trains?.[wait.terminal]?.first;
  const m = FIRST_TRAIN_RE.exec(mine) || /^(\d{1,2}):(\d{2})/.exec(String(first || ''));
  if (!m) return false;
  const h = Number(m[1]), min = Number(m[2]);
  const firstNote = `Перший поїзд від станції ${s.name} о ${m[1].padStart(2, '0')}:${m[2]}`;
  // «коли» вже перемкнуте на пізніше: «останній пішов» пораховано від того часу, а не від зараз
  const note = _isAutoWhen() ? firstNote : FIRST_TRAIN_RE.test(mine) ? mine : `${mine}\n${firstNote}`;
  const now = _planNow();
  const d = new Date(now);
  d.setHours(h, min, 0, 0);
  if (d < now) d.setDate(d.getDate() + 1);
  return _setAutoWhen(new Date(d.getTime() - (lead || 0) * 1000), note, s.slug);
}

/** Довше (с) першого рейсу не чекаємо: «коли» перемикається на нього, як і на перший поїзд. */
const LONG_WAIT_S = 15 * 60;
/** На зупинці — трохи раніше за перший рейс: його час орієнтовний. */
const EARLY_S = 3 * 60;

/** Наземний транспорт ще (вже) не їздить — ставить час його першого рейсу. true, якщо поставив. */
function _autoFirstRide(ride, lead) {
  if (!_canAutoWhen() || !ride?.wait.first || ride.wait.avg <= LONG_WAIT_S) return false;
  return _setAutoWhen(new Date(ride.wait.first.getTime() - (lead + EARLY_S) * 1000), _firstRideNote(ride));
}

/** З обраним часом «(за 20 хвилин)» рахувалося б від нього, а не від зараз — прибираємо. */
const _noCount = n => (route.when ? n.replace(/ \(за [^)]*\)/g, '') : n);

/**
 * «Перший поїзд…» зі станції посадки — одразу під часом (Linka); з автоматичним
 * ранковим часом — нотатка, порахована на «зараз» (крім станції, закритої через тривогу:
 * поїзда з неї не буде, їдемо автобусом). Решта приміток — як були.
 */
function _splitFirstNotes(all, boardingNotes = []) {
  const firstNotes = _isAutoWhen() ? [route.whenAuto].filter(w => !_outOfService(_st(w.slug))).map(w => w.note)
    : all.filter(n => (FIRST_TRAIN_RE.test(n) || n.includes(' пішов о ')) && boardingNotes.includes(n));
  return {
    firstNotes: _isAutoWhen() ? firstNotes : firstNotes.map(_noCount),
    notes: all.filter(n => !firstNotes.includes(n)).map(_noCount),
  };
}

const _hhmm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Рядок «коли» під точками маршруту. */
function _whenHtml() {
  const w = route.when;
  const btn = (val, text, on) => `<button type="button" class="route-when-btn${on ? ' is-active' : ''}" data-when="${val}" aria-pressed="${on}">${text}</button>`;
  const pick = w ? `<div class="route-when-pick">
      <input type="time" class="route-when-time" value="${String(w.h).padStart(2, '0')}:${String(w.m).padStart(2, '0')}" aria-label="Час виїзду">
      <div class="route-when-btns">${btn('weekday', 'будні', !w.weekend)}${btn('weekend', 'вихідні', w.weekend)}</div>
    </div>` : '';
  return `<div class="route-when">
      <span class="route-end-label">коли</span>
      <div class="route-when-btns">${btn('now', 'Зараз', !w)}${btn('pick', 'Обрати час', !!w)}</div>
    </div>${pick}`;
}

/** «прибуття ~09:24» — лише з обраним часом. */
const _arriveHtml = sec => route.when && Number.isFinite(sec)
  ? `<div class="route-total-range">прибуття ~${_hhmm(new Date(_planNow().getTime() + sec * 1000))}</div>`
  : '';

/**
 * Відкриває шторку «Маршрут».
 * @param {{ from?: string|null, to?: string|null, toStop?: number|null,
 *   toFocus?: import('./exitFocus.js').ExitFocus|null }} [opts] — кінцева (з картки станції)
 *   або зупинка наземного транспорту (індекс у ground-stops.json, з пошуку);
 *   toFocus — картку відкрили з адреси: той самий вихід і пішки до будинку
 */
export function openRouteSheet({ from = null, to = null, toStop = null, toFocus = null } = {}) {
  _ensureSheet();
  const saved = from || Storage.get(STORAGE_KEYS.ROUTE_FROM);
  route.toStop = Number.isInteger(toStop) ? toStop : null;
  route.fromStop = null;
  route.toNearest = false;
  // Перемикач «Зупинки громадського транспорту» щоразу ввімкнений, якщо їх увімкнено в налаштуваннях
  route.stopsOn = true;
  route.to   = to && _st(to) ? to : null;
  route.from = saved && _st(saved) && saved !== route.to ? saved : null;
  route.via  = null;
  route.viaOn = false;
  route.exit = null;
  route.toAddr = null;
  if (route.to && toFocus?.slug === route.to && toFocus.num) {
    route.exit = String(toFocus.num);
    if (toFocus.address) {
      const house = toFocus.address.split(',').pop()?.trim() || '';
      route.toAddr = { label: toFocus.address, house, district: '', note: '', slug: route.to, num: route.exit, m: toFocus.m || 0 };
    }
  }
  route.exitOpen = false;
  route.moreOpen = false;
  // Ранковий час, виставлений автоматично, — не переносимо на наступне відкриття
  if (_isAutoWhen()) route.when = null;
  route.whenAuto = null;
  route.nowPinned = false;
  route.pick = _nextPick();
  _opened = true;
  render();
  showSheet(sheet, 'sheet-scrollable');
  _adaptToKeyboard();
}

// «Назад» повертає той самий маршрут, там само прокручений
registerSheetRestore('routeSheet', () => {
  if (!sheet) return null;
  const snap = { ...route };
  const scroll = $body()?.scrollTop || 0;
  return { reopen: () => { Object.assign(route, snap); _scrollBack = scroll; resumeRouteSheet(); } };
});

/** Вкладка «Маршрут» з пошуку: вперше — новий маршрут, далі — такий, як лишили. */
export function openRouteTab() {
  if (!_opened) { openRouteSheet(); return; }
  resumeRouteSheet();
  _adaptToKeyboard();
}

/** Відкриває «Маршрут» у тому вигляді, в якому його лишили. */
function resumeRouteSheet() {
  _ensureSheet();
  if (_isAutoWhen()) route.when = null;
  route.whenAuto = null;
  render();
  showSheet(sheet, 'sheet-scrollable');
  const body = $body();
  if (body) body.scrollTop = _scrollBack;
}

/** Картка станції з «Маршруту»: у її заголовку буде кнопка «назад». */
function _openCard(slug) {
  if (!_st(slug)) return;
  _scrollBack = $body()?.scrollTop || 0;
  _vpCleanup?.();
  bus.emit('station:open', { slug });
}

/** Перемальовує відкриту шторку (напр. секундомір зупинили з плашки). */
function refreshRouteSheet() {
  if (sheet?.classList.contains('sheet-open')) render();
}

/** Поточний вибір — для секундоміра. */
function currentRoute() {
  return { ...route };
}

function _ensureSheet() {
  if (sheet) return;
  sheet = document.createElement('div');
  sheet.id = 'routeSheet';
  sheet.className = 'station-sheet route-sheet sheet-scrollable';
  sheet.innerHTML = `
    <div class="sheet-handle-bar">
      <div class="sheet-handle"></div>
      <span class="sheet-sheet-title sr-only">Маршрут</span>
      ${sheetTabsHtml('route')}
      <div class="sheet-head-right">
        <button type="button" class="sheet-action-btn route-share-btn" id="routeShare" aria-label="Поділитися маршрутом" hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v13M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>
        </button>
        <button class="sheet-close-btn" id="routeClose" aria-label="Закрити">✕</button>
      </div>
    </div>
    <div class="sheet-body route-body" id="routeBody"></div>`;
  document.body.appendChild(sheet);

  const refresh = () => { if (!route.pick) refreshRouteSheet(); };
  bus.on('air-alert:changed', refresh);
  // Мости об'їзду пораховано з відкритими виходами (а з «Потрібен ліфт» — з ліфтом):
  // нові дані, «вже працює» чи тумблер доступності могли їх змінити
  const dropBridges = () => { _bridgeCache = { data: null, map: null }; };
  bus.on('vestibule:reports-changed', dropBridges);
  bus.on('map:update-accessibility', dropBridges);
  bus.on('data:stations-hydrated', () => { dropBridges(); refresh(); });

  sheet.querySelector('#routeClose').addEventListener('click', closeRouteSheet);
  sheet.querySelector('#routeShare').addEventListener('click', _share);
  bindSheetTabs(sheet, () => {
    /** @type {HTMLElement|null} */ (sheet.querySelector('.route-pick-input'))?.blur();
    _vpCleanup?.();
  });
  initKinematicSwipe(sheet, () => $body(), closeRouteSheet);

  sheet.addEventListener('click', e => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (t.closest('.route-via-add')) {
      route.viaOn = true;
      route.pick = 'via';
      render();
      return;
    }
    if (t.closest('.route-via-remove')) {
      route.viaOn = false;
      route.via = null;
      route.pick = _nextPick();
      render();
      return;
    }
    const end = /** @type {HTMLElement|null} */ (t.closest('.route-end[data-pick]'));
    if (end) {
      const which = /** @type {'from'|'via'|'to'} */ (end.dataset.pick);
      route.pick = route.pick === which && route[which] ? null : which;
      render();
      return;
    }
    if (t.closest('.route-swap')) {
      if (!route.from && !route.to && route.fromStop == null && route.toStop == null) return;
      // Зупинка теж міняється місцями: «до зупинки» ↔ «від зупинки». «Найближча станція» — лише «куди».
      [route.from, route.to] = [route.to, route.from];
      [route.fromStop, route.toStop] = route.toNearest ? [null, route.fromStop] : [route.toStop, route.fromStop];
      route.toNearest = false;
      route.exit = null;
      route.toAddr = null;
      if (route.from) Storage.set(STORAGE_KEYS.ROUTE_FROM, route.from);
      route.pick = _nextPick();
      render();
      return;
    }
    const stopItem = /** @type {HTMLElement|null} */ (t.closest('.route-pick-list .route-stop-item'));
    if (stopItem) {
      // Маршрут із зупинкою «через» не враховує — прибираємо, щоб не показувати зайвого
      route.viaOn = false;
      route.via = null;
      if (route.pick === 'from') {
        route.fromStop = Number(stopItem.dataset.stop);
        route.from = null;
      } else {
        route.toStop = Number(stopItem.dataset.stop);
        route.to = null;
        route.toNearest = false;
        route.toAddr = null;
      }
      route.exit = null;
      route.exitOpen = false;
      route.pick = _nextPick();
      render();
      return;
    }
    if (t.closest('.route-pick-list .route-nearest-item')) {
      route.toNearest = true;
      route.to = null;
      route.toStop = null;
      route.toAddr = null;
      route.exit = null;
      route.exitOpen = false;
      route.pick = _nextPick();
      render();
      return;
    }
    const addrItem = /** @type {HTMLElement|null} */ (t.closest('.route-pick-list .route-addr-item'));
    if (addrItem) {
      const input = /** @type {HTMLInputElement|null} */ (sheet?.querySelector('.route-pick-input'));
      const dest = addressDestinations(input?.value || '')[Number(addrItem.dataset.addr)];
      if (dest) _chooseAddress(dest);
      return;
    }
    const item = t.closest('.route-pick-list .search-item');
    if (item) {
      _choose(item.dataset.slug);
      return;
    }
    const toCard = /** @type {HTMLElement|null} */ (t.closest('.route-st-link, .route-seat-row'));
    if (toCard?.dataset.slug) {
      _openCard(toCard.dataset.slug);
      return;
    }
    const whenBtn = /** @type {HTMLElement|null} */ (t.closest('.route-when-btn'));
    if (whenBtn) {
      const v = whenBtn.dataset.when;
      if (v === 'now') { route.when = null; route.nowPinned = true; }
      else if (v === 'pick' && !route.when) {
        // Типово — найближчі 5 хв і сьогоднішній тип дня
        const d = new Date(appNow().getTime() + 5 * 60000);
        d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
        route.when = { h: d.getHours(), m: d.getMinutes(), weekend: _isWeekendAt(appNow()) };
      } else if (route.when && (v === 'weekday' || v === 'weekend')) route.when = { ...route.when, weekend: v === 'weekend' };
      render();
      return;
    }
    if (t.closest('.route-more-toggle')) {
      route.moreOpen = !route.moreOpen;
      render();
      return;
    }
    if (t.closest('.route-exit-toggle')) {
      route.exitOpen = !route.exitOpen;
      render();
      return;
    }
    const opt = /** @type {HTMLElement|null} */ (t.closest('.route-exit-opt'));
    if (opt) {
      route.exit = opt.dataset.exit || null;
      route.exitOpen = false;
      // Інший вихід — уже не до адреси, а просто до станції
      if (route.toAddr && route.exit !== route.toAddr.num) route.toAddr = null;
      render();
    }
  });

  sheet.addEventListener('keydown', e => {
    const row = /** @type {HTMLElement} */ (e.target).closest?.('.route-seat-row');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); _openCard(/** @type {HTMLElement} */ (row).dataset.slug || ''); }
  });

  sheet.addEventListener('click', e => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (!t.closest('.route-stops-icon')) return;
    const on = !route.stopsOn;
    _setStopsOn(on);
    const icon = sheet?.querySelector('.route-stops-icon');
    if (icon) showIconLabelToast(icon, on ? 'пошук зупинок увімкнено' : 'пошук зупинок вимкнено');
  });

  sheet.addEventListener('change', e => {
    const input = /** @type {HTMLInputElement} */ (e.target);
    if (!input.classList.contains('route-when-time') || !route.when) return;
    const [h, m] = input.value.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return;
    route.when = { ...route.when, h, m };
    render();
  });

  sheet.addEventListener('input', e => {
    const input = /** @type {HTMLInputElement} */ (e.target);
    if (!input.classList.contains('route-pick-input')) return;
    const list = sheet.querySelector('.route-pick-list');
    if (list) list.innerHTML = _pickListHtml(input.value);
  });
}

function closeRouteSheet() {
  if (!sheet) return;
  /** @type {HTMLElement|null} */ (sheet.querySelector('.route-pick-input'))?.blur();
  _vpCleanup?.();
  hideSheet(sheet);
}

function _choose(slug) {
  if (!route.pick || !_st(slug)) return;
  // Одна станція — лише в одному полі
  for (const k of /** @type {const} */ (['from', 'via', 'to'])) if (k !== route.pick && route[k] === slug) route[k] = null;
  route[route.pick] = slug;
  if (route.pick === 'to') { route.exit = null; route.exitOpen = false; route.toStop = null; route.toNearest = false; route.toAddr = null; }
  if (route.pick === 'from') route.fromStop = null;
  if (route.from) Storage.set(STORAGE_KEYS.ROUTE_FROM, route.from);
  route.pick = _nextPick();
  render();
}

/** Адреса в «куди»: станція з найближчим відкритим виходом, цей вихід і пішки до будинку. */
function _chooseAddress(/** @type {AddrDest} */ dest) {
  if (route.pick !== 'to' || !_st(dest.slug)) return;
  if (route.from === dest.slug) route.from = null;
  if (route.via === dest.slug) route.via = null;
  route.to = dest.slug;
  route.exit = dest.num;
  route.exitOpen = false;
  route.toStop = null;
  route.toNearest = false;
  route.toAddr = dest;
  route.pick = _nextPick();
  render();
}

const WALK_M_PER_MIN = 75;   // як у пошуку адрес (~4,5 км/год)
/** Відстані маршруту разом із «пішки» від виходу до адреси «куди». */
/** Будинок далі 5 км від метро: туди не пішки — у час і відстані маршруту не додаємо (Linka 2026-12-24). */
const _addrFar = () => !!route.toAddr && route.toAddr.m > FAR_M;
const _withAddrWalk = d => (route.toAddr && !_addrFar() ? { ...d, walk: d.walk + route.toAddr.m } : d);
/** Секунди пішки від виходу до адреси «куди» (0 — адреси немає або вона далі 5 км). */
const _addrWalkS = () => (route.toAddr && !_addrFar() ? route.toAddr.m / WALK_M_PER_MIN * 60 : 0);

// ── Розмітка ─────────────────────────────────────────────────

function _endHtml(which) {
  const slug  = route[which];
  const s     = _st(slug);
  const label = which === 'from' ? 'звідки' : which === 'via' ? 'через' : 'куди';
  const stop  = which === 'to' ? _stop() : which === 'from' ? _fromStop() : null;
  const nearest = which === 'to' && route.toNearest;
  const color = s ? lineTextColor(stationColor(s)) : stop || nearest ? 'var(--text-muted)' : 'var(--border)';
  const addr  = which === 'to' && route.toAddr && s ? route.toAddr : null;
  // «Потрібен ліфт», а ліфта немає: що на станції є, другим рядком
  const acc   = s && !stop && !nearest ? noLiftAccessText(s) : '';
  const name  = addr ? `<span class="route-end-addr">${escapeHtml(addr.label)}</span><span class="route-end-sub">${escapeHtml([`${s.name}, вихід ${addr.num}`, acc].filter(Boolean).join(' · '))}</span>`
    : stop ? escapeHtml(stop.name) : nearest ? NEAREST_TEXT
    : s && acc ? `<span class="route-end-st">${escapeHtml(s.name)}</span><span class="route-end-sub">${escapeHtml(acc)}</span>`
    : s ? escapeHtml(s.name) : '<span class="route-end-empty">оберіть зі списку</span>';
  const active = route.pick === which ? ' is-picking' : '';
  // Рядок, який зараз обирають, і є полем пошуку — окремого поля немає (Linka 2026-12-17)
  if (route.pick === which) {
    const ph = which === 'to' ? (_stopsAllowed() && route.stopsOn ? 'станція, зупинка чи адреса' : 'станція чи адреса')
      : _stopsAllowed() && route.stopsOn ? 'станція чи зупинка' : 'оберіть зі списку';
    // Іконка автобуса праворуч у «куди» (і в «звідки») вмикає зупинки (Linka 2026-12-18)
    const icon = _stopsAllowed()
      ? `<button type="button" class="route-stops-icon${route.stopsOn ? ' is-on' : ''}" aria-pressed="${route.stopsOn}"
          aria-label="Зупинки громадського транспорту">${BUS_ICON}</button>`
      : '';
    return `<div class="route-end is-picking route-end-typing${icon ? ' has-stops-icon' : ''}">
      <span class="route-end-label">${label}</span>
      <span class="route-end-line" style="background-color:${color}"></span>
      <input type="text" class="route-pick-input route-end-input" placeholder="${ph}"
        aria-label="${label[0].toUpperCase() + label.slice(1)}: назва станції" autocomplete="off">
      ${icon}
    </div>`;
  }
  return `<button type="button" class="route-end${active}" data-pick="${which}" aria-expanded="${route.pick === which}">
      <span class="route-end-label">${label}</span>
      <span class="route-end-line" style="background-color:${color}"></span>
      <span class="route-end-name${addr ? ' has-addr' : acc ? ' has-acc' : ''}">${name}</span>
    </button>`;
}

function _pickListHtml(query) {
  const q = String(query || '').trim().toLowerCase();
  const all = Object.values(state.stationsData || {});
  let list = q ? matchStations(q, all).filter(m => !m.isExitOnly).map(m => m.s)
               : [...all].sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  // Точних збігів немає — назви з помилкою («хрещятик»)
  if (q && !list.length) list = fuzzyMatchStations(q, all);
  const skip = new Set(['from', 'via', 'to'].filter(k => k !== route.pick).map(k => route[k]).filter(Boolean));
  const rows = list.filter(s => !skip.has(s.slug)).map(s => stationItemHtml(s)).join('');
  // Від зупинки можна їхати до найближчої станції, а не конкретної (Linka 2026-12-18)
  const nearest = route.pick === 'to' && route.fromStop != null && (!q || NEAREST_TEXT.includes(q))
    ? `<div class="search-item route-nearest-item">
        <div class="search-item-line route-stop-line"></div>
        <div class="search-item-text"><span>${NEAREST_TEXT}</span></div>
      </div>`
    : '';
  const stops = _stopPickHtml(q);
  return (nearest + rows + stops + _addrPickHtml(query))
    || `<p class="fav-empty-text">${_stopsAsked(q) && stopsPending() ? STOPS_LOADING : 'Нічого не знайдено'}</p>`;
}
const STOPS_LOADING = 'Дані ще завантажуються…';

/** Адреси в списку «куди» (з номером будинку): «вулиця, 21» і станція з виходом. */
function _addrPickHtml(query) {
  if (route.pick !== 'to' || route.fromStop != null) return '';
  const list = addressDestinations(String(query || ''), ok => {
    const input = /** @type {HTMLInputElement|null} */ (sheet?.querySelector('.route-pick-input'));
    const el = sheet?.querySelector('.route-pick-list');
    if (!input || !el || !input.value) return;
    // Не завантажилося — не перемальовуємо: це одразу просило б файл знову, без кінця
    if (ok) el.innerHTML = _pickListHtml(input.value);
    else el.querySelector('.search-addr-note')?.replaceChildren('Не вдалося завантажити адреси. Перевірте інтернет');
  });
  if (!list.length) {
    // Замість «Нічого не знайдено»: пояснюємо, чому адреси немає
    const why = addressDestinationsWhy();
    const note = why === 'loading' ? 'адреси завантажуються' : why === 'far' ? FAR_TEXT : '';
    return note ? `<div class="search-section-title">Адреси</div><div class="search-addr-note">${note}</div>` : '';
  }
  return `<div class="search-section-title">Адреси</div>${list.map((d, i) => {
    const s = _st(d.slug);
    const hint = [d.district, `${s?.name || ''}, вихід ${d.num}`, d.m > FAR_M ? `~${_walkText(d.m)}` : `${_walkText(d.m)} пішки`, d.note].filter(Boolean).join(' · ');
    return `<div class="search-item route-addr-item" data-addr="${i}" role="button" tabindex="0">
      <div class="search-item-line" style="background-color:${lineTextColor(stationColor(s))}"></div>
      <div class="search-item-text"><span>${escapeHtml(d.label)}</span><span class="search-item-hint">${escapeHtml(hint)}</span>${d.other ? OTHER_BANK : ''}</div>
    </div>`;
  }).join('')}`;
}

/** Зупинку можна обрати в «куди» або «звідки» (не в обох одразу), якщо їх увімкнено в налаштуваннях. */
const _stopsAllowed = () => getPref('stopsInSearch')
  && ((route.pick === 'to' && route.fromStop == null) || (route.pick === 'from' && route.toStop == null));
const NEAREST_TEXT = 'найближча станція метро';
/** Вмикає/вимикає зупинки в полі «куди» і оновлює кнопки без перемальовки поля. */
const BUS_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 18v2M16 18v2"/><circle cx="8" cy="14.5" r=".6"/><circle cx="16" cy="14.5" r=".6"/></svg>';

function _setStopsOn(on) {
  if (route.stopsOn === on) return;
  const old = /** @type {HTMLInputElement|null} */ (sheet?.querySelector('.route-pick-input'));
  const q = old?.value || '';
  route.stopsOn = on;
  if (!on) { if (route.pick === 'from') route.fromStop = null; else route.toStop = null; }
  render();
  const input = /** @type {HTMLInputElement|null} */ (sheet?.querySelector('.route-pick-input'));
  const list = sheet?.querySelector('.route-pick-list');
  if (input && q) { input.value = q; if (list) list.innerHTML = _pickListHtml(q); }
}


/** Чи шукаємо зупинки за цим запитом (від 3 літер). */
const _stopsAsked = q => _stopsAllowed() && route.stopsOn && q.length >= 3;

/** Зупинки громадського транспорту в списку «куди» / «звідки» (від 3 літер). */
function _stopPickHtml(q) {
  if (!_stopsAsked(q)) return '';
  const data = groundStopsData(() => {
    const input = /** @type {HTMLInputElement|null} */ (sheet?.querySelector('.route-pick-input'));
    const list = sheet?.querySelector('.route-pick-list');
    if (input && list) list.innerHTML = _pickListHtml(input.value);
  }, () => {
    const empty = sheet?.querySelector('.route-pick-list > .fav-empty-text');
    if (empty?.textContent === STOPS_LOADING) empty.textContent = 'Не вдалося завантажити зупинки. Перевірте інтернет';
  });
  if (!data) return '';
  return matchStops(q).filter(st => Object.keys(st.routes).length).slice(0, 12).map(st => {
    const near = st.near[0] && _st(st.near[0][0]) ? _gen(st.near[0][0]) : '';
    const kinds = ['tram', 'trolley', 'bus', 'minibus'].filter(k => st.routes[k]?.length)
      .map(k => {
        const refs = [...st.routes[k]].sort((x, y) => (parseInt(x, 10) || 0) - (parseInt(y, 10) || 0));
        return `${KIND_ICON[k]} ${refs.slice(0, 4).join(', ')}${refs.length > 4 ? '…' : ''}`;
      }).join(' · ');
    return `<div class="search-item route-stop-item" data-stop="${st.idx}" role="button" tabindex="0">
      <div class="search-item-line route-stop-line"></div>
      <div class="search-item-text"><span>${escapeHtml(st.name)}</span><span class="search-item-hint">${escapeHtml([kinds, near ? `біля ${near}` : ''].filter(Boolean).join(' · '))}</span></div>
    </div>`;
  }).join('');
}

/** Текст виходу num зі станції s (рядки через <br>). */
function _exitText(s, num) {
  for (const item of Object.values(s?.exits_catalog || {})) {
    const e = (item?.exit_numbers || []).find(x => String(x.num) === String(num));
    if (e) return e.text || '';
  }
  return '';
}

/** Розкривний «обрати вихід» під результатом: виходи стовпчиком з описами. */
function _exitsHtml() {
  const s = _st(route.to);
  if (!s || route.pick) return '';
  const nums = streetExits(s, (item, id) => isVestibuleClosed(s.slug, { ...item, id }));
  if (nums.length < 2) return '';
  const opt = (val, num, text) => `<button type="button" class="route-exit-opt${(route.exit || '') === val ? ' is-active' : ''}" data-exit="${val}" aria-pressed="${(route.exit || '') === val}">
      <span class="route-exit-num">${num}</span>
      <span class="route-exit-text">${text}</span>
    </button>`;
  const list = route.exitOpen
    ? `<div class="route-exit-list" role="group" aria-label="Вихід на станції ${escapeHtml(s.name)}">
        ${opt('', '', 'будь-який')}
        ${nums.map(n => opt(n, escapeHtml(n), richText(_exitText(s, n)) || `вихід ${escapeHtml(n)}`)).join('')}
      </div>`
    : '';
  // Без вибору — лише стрілка (Linka), з вибором — «вихід N»
  // Обраний вихід: «вихід 6, вул. Хорива» — номер і перший рядок орієнтирів (Linka)
  const first = route.exit
    ? (_exitText(s, route.exit).split(/<br\s*\/?>/i)[0] || '').replace(/<[^>]*>/g, '').trim()
    : '';
  const chosen = route.exit ? escapeHtml(`вихід ${route.exit}${first ? `, ${first}` : ''}`) : '';
  return `<div class="route-exits${route.exitOpen ? ' is-open' : ''}">
      <button type="button" class="route-exit-toggle" aria-expanded="${route.exitOpen}">
        <span>обрати вихід</span>
        ${chosen ? `<span class="route-exit-chosen">${chosen}</span>` : ''}
        <svg class="route-exit-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      ${list}
    </div>`;
}

const _perehony = n => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} перегін`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} перегони`;
  return `${n} перегонів`;
};

/** Виділений блок «куди сідати»: підпис і пілюлі вагон / двері, як у картці станції. */
const _seatBlock = (label, positions, color, slug, html = false) => `<div class="route-seat">
    ${label ? `<div class="route-seat-label">${html ? label : escapeHtml(label)}</div>` : ''}
    <div class="route-seat-grid">${positions.slice(0, 2).map(p => `<div class="route-seat-row" role="link" tabindex="0" data-slug="${escapeHtml(slug)}" aria-label="Картка станції ${escapeHtml(_st(slug)?.name || '')}">${pill('вагон', p.wagon, color)}${p.doors ? pill('двері', p.doors, color) : ''}</div>`).join('<div class="route-seat-or">або</div>')}</div>
  </div>`;

/**
 * Де сідати в поїзд кроку ride: групи {підпис, позиції} — до переходу чи виходу на наступній станції.
 * labelHtml — підпис з даних (richText), label — той самий без тегів (для картинки).
 * @returns {{ label:string, labelHtml:string, positions:any[] }[]}
 */
function _seatGroups(step, next, trip) {
  const g = (labelHtml, positions) => positions?.length
    ? [{ labelHtml, label: String(labelHtml).replace(/<[^>]*>/g, ''), positions }] : [];
  if (next?.kind === 'transfer') {
    // Без підпису (Linka): «ближче до переходу» нічого не пояснює — і так видно, що далі перехід
    return g('', next.positions);
  }
  if (next?.kind !== 'out') return [];
  const s = _st(step.to);
  const prev = trip.path[trip.path.length - 2];
  let groups = exitGroups(state.stationsData, step.to, prev, (item, id) => isVestibuleClosed(s.slug, { ...item, id }));
  // Доступність увімкнена: лише місця біля ліфта, якщо на станції він є (liftExits.js)
  const liftOnly = highlightLifts();
  const single = groups.length === 1;
  if (liftOnly) {
    const lifted = groups.map(gr => ({ ...gr, positions: gr.positions.filter(isLiftPos) })).filter(gr => gr.positions.length);
    if (lifted.length) groups = lifted;
  }
  // Один вестибюль (Linka): усі виходи з одного місця — підпис не потрібен, лише вагон і двері
  if (single) return g('', groups[0].positions);
  // Вихід обирають лише на кінцевій; на проміжній станції — усі вестибюлі
  if (trip.exitNum) {
    // Той самий номер буває в двох вестибюлях: сходи й ліфт (Іподром)
    const lifted = liftOnly
      ? groups.filter(gr => gr.nums.includes(String(trip.exitNum))).flatMap(gr => gr.positions).filter(isLiftPos) : [];
    return g(escapeHtml(`ближче до виходу ${trip.exitNum}`), lifted.length ? lifted : next.positions);
  }
  // Підписи вестибюлів беремо з даних (exits_catalog.label), як у картці станції
  return groups.flatMap(gr => g(gr.labels.length
    ? gr.labels.map(richText).join(' / ')
    : escapeHtml(`ближче до ${gr.nums.length > 1 ? 'виходів' : 'виходу'} ${gr.nums.join(', ')}`), gr.positions));
}

function _seatHtml(step, next, trip) {
  const color = LINE_COLOR[step.line] || '';
  return _seatGroups(step, next, trip).map(gr => _seatBlock(gr.labelHtml, gr.positions, color, step.to, true)).join('');
}

/** Назва станції, що відкриває її картку. */
const _link = (slug, text) =>
  `<button type="button" class="route-st-link" data-slug="${escapeHtml(slug)}">${escapeHtml(text)}</button>`;

/** Текст кроку (HTML), підписи, хвилини, колір лінії (null — пішки). Спільне для шторки й картинки. */
function _stepParts(step, trip) {
  const s = _st(step.slug);
  const lineColor = step.line ? lineTextColor(LINE_COLOR[step.line] || '') : 'var(--text-muted)';
  let text = '', sub = '', min = `${fmtMin(step.s)} хв`;
  switch (step.kind) {
    case 'in':
      text = `від входу до перону, ${_link(step.slug, s?.name || '')}`;
      if (step.measured) sub = '<span class="route-step-sub">заміряно</span>';
      break;
    case 'wait': {
      const i = trip.path.indexOf(step.slug);
      text = `очікування поїзда у бік <span class="route-st-name">${escapeHtml(_gen(trip.path[i + 1]))}</span>`;
      const iv = step.interval;
      if (iv) {
        const a = Math.round(iv[0] / 60), b = Math.round(iv[1] / 60);
        sub = `<span class="route-step-sub">інтервал ${a === b ? a : `${a}–${b}`} хв</span>`;
      }
      min = `~${fmtMin(step.s)} хв`;
      break;
    }
    case 'ride':
      text = `у поїзді до ${_link(step.to, _gen(step.to))}, ${_perehony(step.spans)}`;
      break;
    case 'transfer':
      text = `перехід на ${_link(step.to, _st(step.to)?.name || '')}`;
      break;
    case 'out':
      text = trip.exitNum ? `від вагона до виходу ${escapeHtml(trip.exitNum)}` : 'від вагона до виходу на вулицю';
      if (step.measured) sub = '<span class="route-step-sub">заміряно</span>';
      break;
  }
  if (step.corrected) sub += '<span class="route-step-sub">уточнено</span>';
  return { text, sub, min, lineColor: step.kind === 'wait' || step.kind === 'ride' ? lineColor : null };
}

function _stepHtml(step, trip, i) {
  const { text, sub, min, lineColor } = _stepParts(step, trip);
  const seat = step.kind === 'ride' ? _seatHtml(step, trip.steps[i + 1], trip) : '';
  const dot = lineColor
    ? `<span class="route-step-dot" style="background-color:${lineColor}"></span>`
    : '<span class="route-step-dot is-walk"></span>';
  const conf = step.confKey && isDevMode()
    ? ` data-conf-slug="${escapeHtml(step.confSlug)}" data-conf-key="${escapeHtml(step.confKey)}" data-est="${Math.round(step.s)}"`
    : '';
  return `<li class="route-step route-step-${step.kind}"${conf}>${dot}
      <span class="route-step-text">${text}${sub}</span>
      <span class="route-step-min">${min}</span>
      ${seat ? `<div class="route-seats">${seat}</div>` : ''}
    </li>`;
}

/** Де стати в поїзді: для кожної поїздки — станція виходу (пересадка чи кінцева), вагон і двері. */
function _seatsSummaryHtml(trip) {
  const items = trip.steps.map((st, i) => {
    if (st.kind !== 'ride') return '';
    const next = trip.steps[i + 1];
    const seat = _seatHtml(st, next, trip);
    if (!seat) return '';
    // Підписи Linka: «пересядьте тут» на пересадці, «вийдіть тут» на кінцевій
    const action = next?.kind === 'transfer' ? 'пересядьте тут' : 'вийдіть тут';
    return `<div class="route-seat-stop">
        <div class="route-seat-action">${action}</div>
        <div class="route-seat-station">${_link(st.to, _st(st.to)?.name || '')}</div>
        ${seat}
      </div>`;
  }).join('');
  return items;
}

/** «далі пішки 330 м · 4 хв до …» під «вийдіть тут», коли «куди» — адреса. */
function _addrWalkHtml() {
  const text = _addrWalkText();
  return text ? `<div class="route-addr-walk">${escapeHtml(text)}</div>` : '';
}
/** Той самий рядок для шторки й картинки «поділитися». */
function _addrWalkText() {
  const a = route.toAddr;
  if (!a) return '';
  if (_addrFar()) return `далі транспортом до буд. ${a.house} ~${_walkText(a.m)}`;
  return `далі пішки ${_walkText(a.m)} · ${fmtMin(_addrWalkS())} хв до буд. ${a.house}`;
}

/** Останній крок у «додатковій інформації»: від виходу пішки до адреси. */
function _addrStepHtml() {
  const a = route.toAddr;
  if (!a) return '';
  if (_addrFar()) return `<li class="route-step route-step-addr"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">транспортом до буд. ${escapeHtml(a.house)}<span class="route-step-sub">~${_walkText(a.m)}</span></span>
      <span class="route-step-min"></span>
    </li>`;
  return `<li class="route-step route-step-addr"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">пішки до буд. ${escapeHtml(a.house)}<span class="route-step-sub">~${_walkText(a.m)}</span></span>
      <span class="route-step-min">${fmtMin(_addrWalkS())} хв</span>
    </li>`;
}

/** Примітка під кроками (текст Linka); до адреси час рахуємо разом із «пішки до буд. N». */
const _footNote = () => 'Орієнтовний час в дорозі розраховано від входу метро на станції посадки до '
  + (route.toAddr && !_addrFar() ? `буд. ${route.toAddr.house}` : 'виходу з метро на станції прибуття');

/** «Станція X зараз не працює». */
const _closedHtml = s => `<p class="route-note">Станція ${escapeHtml(s?.name || '')} зараз не працює</p>`;

/** «73 хв»; від двох годин (чекати першого рейсу) — «3 год 25 хв». */
const _groundTime = sec => (sec < 7200 ? `${fmtMin(sec)} хв` : _dur(sec));

/** «від 21 до 31 хв, залежно від поїздів і транспорту» — лише від того, чим справді їдемо. */
function _groundRange(g) {
  const lo = _groundTime(g.total.lo), hi = _groundTime(g.total.hi);
  if (lo === hi) return '';
  const by = [g.trip?.steps.some(st => st.kind === 'ride') ? 'поїздів' : '', g.opt.ride ? 'транспорту' : ''].filter(Boolean);
  return `від ${hi.includes('год') ? lo : lo.replace(' хв', '')} до ${hi}${by.length ? `, залежно від ${by.join(' і ')}` : ''}`;
}

// ── До зупинки наземного транспорту ──────────────────────────

/** Обрана зупинка «куди» ({ name, lon, lat, near, routes }) або null. */
function _stop() {
  if (route.toStop == null) return null;
  const data = groundStopsData(() => render());
  return data?.stops[route.toStop] || null;
}

const KIND_ICON = { tram: '🚋', trolley: '🚎', bus: '🚌', minibus: '🚐' };
const KIND_NAME = { tram: 'трамвай', trolley: 'тролейбус', bus: 'автобус', minibus: 'маршрутка' };
const KIND_OF = { tram: 'трамвая', trolley: 'тролейбуса', bus: 'автобуса', minibus: 'маршрутки' };

/**
 * Номери маршрутів поїздки: «тролейбус 30», кілька — «тролейбус 30, 42 або автобус 24»
 * (вид — щоразу, коли змінюється). names — KIND_NAME чи KIND_ICON.
 * @param {{ kind:string, ref:string, group?:Array<{kind:string, ref:string}> }} r
 */
function _rideRefs(r, names = KIND_NAME) {
  const list = r.group || [r];
  const parts = list.map((x, i) => (i && list[i - 1].kind === x.kind ? x.ref : `${names[x.kind] || ''} ${x.ref}`.trim()));
  return parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(', ')} або ${parts[parts.length - 1]}`;
}

/** Крок поїздки: «🚎 30 у бік <кінцева>» або для кількох «🚎 30, 42 або 22К» (кінцеві — рядком нижче). */
function _rideHtml(r, toName) {
  const head = r.group
    ? escapeHtml(_rideRefs(r, KIND_ICON))
    : `${KIND_ICON[r.kind] || ''} ${escapeHtml(r.ref)} у бік <span class="route-st-name">${escapeHtml(r.to)}</span>`;
  const dirs = r.group ? `<span class="route-step-sub">${r.group.map(x => `${escapeHtml(x.ref)} у бік ${escapeHtml(x.to)}`).join(', ')}</span>` : '';
  return `${head}, ${r.stops} ${_zupynok(r.stops)}, до зупинки <span class="route-st-name">${escapeHtml(toName)}</span>${dirs}${_bridgesSub(r)}`;
}

/** Закритий вихід (сам, вестибюль чи прихований) — найближчий відкритий тієї ж станції. */
const _openExit = (slug, num, m) => {
  const s = _st(slug);
  return s ? openExitFor(s, num, m, (item, id) => isVestibuleClosed(slug, { ...item, id }), liftOnlyExits(s)) : null;
};

/**
 * Варіант маршруту із зупинкою: наземна частина opt і поїздка метро trip (або null).
 * shift — секунди до першого поїзда, якщо метро зараз не ходить: у total їх немає.
 * @typedef {{ opt:import('../domain/groundTrip.js').GroundOption, trip:any, shift:number, total:{s:number,lo:number,hi:number} }} Scored
 * @returns {Scored}
 */
function _score(opt, trip, shift) {
  const m = trip?.total || { s: 0, lo: 0, hi: 0 };
  return { opt, trip, shift, total: { s: m.s + opt.s, lo: m.lo + opt.lo, hi: m.hi + opt.hi } };
}

/**
 * Найкращий варіант — той, яким раніше приїдемо, і ще до двох інших: з іншим маршрутом
 * чи станцією (key), не пізніше за найкращий більш ніж на 15 хв.
 * @param {Scored[]} scored
 * @returns {Scored & { alts:Scored[] } | null}
 */
function _pickBest(scored, key = _optKey) {
  if (!scored.length) return null;
  const end = sc => sc.shift + sc.total.s;
  const [best, ...rest] = [...scored].sort((a, b) => end(a) - end(b));
  const seen = new Set([key(best.opt)]);
  const alts = [];
  for (const sc of rest) {
    const k = key(sc.opt);
    if (seen.has(k) || end(sc) - end(best) > 900) continue;
    seen.add(k);
    alts.push(sc);
    if (alts.length === 2) break;
  }
  return { ...best, alts };
}

/** Найшвидший варіант до зупинки: метро до станції + пішки + маршрут. */
function _ground() {
  const data = groundStopsData(() => render());
  if (!data || route.toStop == null || !route.from) return null;
  const now = _planNow();
  const breaks = _breaks();
  const planOpts = { now, override: isDevMode() && _tc ? _tc.timeOverride : null };
  /** @type {Map<string, any>} поїздка метро до виходу станції; null — не доїхати */
  const trips = new Map();
  const metro = (slug, exit) => {
    const key = `${slug}|${exit}`;
    if (!trips.has(key)) {
      const trip = planTrip(state.stationsData, state.lineIntervals, breaks, route.from, slug, { ...planOpts, exitNum: exit });
      const ok = trip && !('blocked' in trip);
      if (ok) trip.exitNum = exit;
      trips.set(key, ok ? { trip, shift: untilFirstTrain(state.stationsData, trip, now) } : null);
    }
    return trips.get(key);
  };
  const opts = groundOptions(data, route.toStop, {
    now,
    // Біля «звідки» сідаємо на наземний транспорт, навіть якщо сама станція через тривогу закрита
    isOpen: slug => !!_st(slug) && (slug === route.from || !_outOfService(_st(slug))),
    openExit: _openExit,
    leave: (slug, exit) => {
      if (slug === route.from) return 0;
      const m = metro(slug, exit);
      return m && m.shift + m.trip.total.s;
    },
  });
  return _pickBest(opts.map(opt => {
    const m = opt.slug === route.from ? null : metro(opt.slug, opt.exit);
    return _score(opt, m?.trip || null, m?.shift || 0);
  }));
}

const _optKey = o => o.ride ? `${o.ride.kind}|${o.ride.ref}` : `walk|${o.slug}`;

const _walkText = m => `${m < 1000 ? `${m} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`}`;

/** Короткий опис варіанта: «Либідська → 🚎 42» */
function _optShort(sc) {
  const st = _st(sc.opt.slug)?.name || '';
  return sc.opt.ride
    ? `${st} → ${_rideRefs(sc.opt.ride, KIND_ICON)}, ~${_groundTime(sc.total.s)}${_ivTail(sc.opt.ride)}${_bridgesTail(sc.opt.ride)}`
    : `${st} → пішки, ~${_groundTime(sc.total.s)}`;
}

/** Умова для маршруту через Дніпро на червоному рівні тривоги (Linka 2026-12-26), інакше ''. */
function _bridgesIf(r) {
  if (!r || !bridgesMayClose() || !_alertCounts()) return '';
  const stops = groundStopsData()?.stops;
  const [a, b] = [stops?.[r.board], stops?.[r.alight ?? route.toStop]];
  return a && b && pointBank([a.lon, a.lat]) !== pointBank([b.lon, b.lat]) ? 'якщо мости відкриті' : '';
}
const _bridgesSub = r => {
  const cond = _bridgesIf(r);
  return cond ? `<span class="route-step-sub">${cond}</span>` : '';
};
/** Те саме в рядку «інші варіанти». */
const _bridgesTail = r => {
  const cond = _bridgesIf(r);
  return cond ? `, ${cond}` : '';
};
/** Інтервал у рядку «інші варіанти»: «, інтервал ~15 хв», з першої зупинки — «, відправлення о 21:05»; без розкладу — нічого. */
const _ivTail = r => r.wait?.dep ? `, відправлення о ${_hhmm(r.wait.dep)}`
  : r.wait?.iv ? `, інтервал${r.group ? ' разом' : ''} ~${r.wait.iv} хв` : '';

/** Блок «після метро»: вихід → зупинка посадки → маршрут у бік … → вийти. */
function _groundHtml(g, stop) {
  const data = groundStopsData();
  const { opt } = g;
  const st = _st(opt.slug);
  const exit = `вихід ${escapeHtml(opt.exit)}`;
  const rows = [];
  if (!opt.ride) {
    rows.push(`<li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">${g.trip ? '' : `${_link(opt.slug, st?.name || '')}, `}${exit}, пішки до зупинки <span class="route-st-name">${escapeHtml(stop.name)}</span><span class="route-step-sub">~${_walkText(opt.walkM)}</span></span>
      <span class="route-step-min">${fmtMin(opt.s)} хв</span></li>`);
  } else {
    const r = opt.ride;
    const board = data?.stops[r.board]?.name || '';
    const walkS = opt.walkM / 1.25;
    rows.push(`<li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">${g.trip ? '' : `${_link(opt.slug, st?.name || '')}, `}${exit}, пішки до зупинки <span class="route-st-name">${escapeHtml(board)}</span><span class="route-step-sub">~${_walkText(opt.walkM)}</span></span>
      <span class="route-step-min">${fmtMin(walkS)} хв</span></li>`);
    rows.push(`<li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">очікування: ${escapeHtml(_rideRefs(r))}<span class="route-step-sub">${_waitSub(r)}</span></span>
      <span class="route-step-min">~${_dur(r.wait.avg)}</span></li>`);
    rows.push(`<li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">${_rideHtml(r, stop.name)}</span>
      <span class="route-step-min">~${fmtMin(r.s)} хв</span></li>`);
  }
  return `<ol class="route-steps route-ground-steps">${rows.join('')}</ol>`;
}

/**
 * З розкладу Київпастрансу: «інтервал ~12 хв», «інтервал ~12 хв, останній ~23:10», «перший ~05:48»
 * (ще не їздить). Без розкладу — «розкладу немає, до 10 хв», уночі «розкладу немає, рахуємо з 06:00».
 */
function _waitSub(r) {
  const w = r.wait;
  if (r.group) {
    // «30 — ~22 хв, 42 — ~27 хв, разом ~12 хв»: сідаємо на той, що приїде першим
    const each = r.group.map(x => `${x.ref} — ${x.iv ? `~${x.iv} хв` : 'розкладу немає'}`).join(', ');
    return `інтервали: ${each}${w.iv ? `, разом ~${w.iv} хв` : ''}${w.last ? `; останній ~${_hhmm(w.last)}` : ''}`;
  }
  if (w.dep) return `відправлення за розкладом о ${_hhmm(w.dep)}${w.last ? `, ${w.pause ? 'перерва після' : 'останній'} ~${_hhmm(w.last)}` : ''}`;
  if (w.first) {
    if (!w.known) return `розкладу немає, рахуємо з ${_hhmm(w.first)}`;
    return `${w.pause ? 'наступний' : 'перший'} ~${_hhmm(w.first)}${w.iv ? `, далі інтервал ~${w.iv} хв` : ''}`;
  }
  const often = w.iv ? `інтервал ~${w.iv} хв` : `${w.known ? '' : 'розкладу немає, '}до ${Math.round(WAIT_MAX_S / 60)} хв`;
  return w.last ? `${often}, ${w.pause ? 'перерва після' : 'останній'} ~${_hhmm(w.last)}` : often;
}

/**
 * Рядок під часом, коли «коли» перемкнулося на перший рейс: «Перший автобус 20 від зупинки «…»
 * о ~05:48»; останній пішов щойно — спершу про нього, як і про поїзд (Linka 2026-12-20).
 */
function _firstRideNote(r) {
  const { first, gone, known, pause } = r.wait;
  if (!known) return `Розкладу ${KIND_OF[r.kind] || ''} ${r.ref} немає, рахуємо з ${_hhmm(first)}`;
  const name = groundStopsData()?.stops[r.board]?.name || '';
  const what = `${KIND_NAME[r.kind] || ''} ${r.ref} від зупинки ${name.includes('«') ? name : `«${name}»`}`;
  return [
    gone && `Останній ${what} ${gone < appNow() ? 'пішов ' : ''}о\u00a0~${_hhmm(gone)}`,
    `${pause ? 'Наступний' : 'Перший'} ${what} о\u00a0~${_hhmm(first)}`,
  ].filter(Boolean).join('\n');
}

const _zupynok = n => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'зупинка';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'зупинки';
  return 'зупинок';
};

function _groundResultHtml() {
  const stop = _stop();
  if (!stop) return groundStopsData(() => render()) ? '<p class="route-note">Зупинку не знайдено</p>' : '';
  const from = _st(route.from);
  if (isStationClosed(from)) return _closedHtml(from);
  let g = _ground();
  // Метро чи транспорт уже/ще не їздять — рахуємо від першого поїзда, як і для маршруту між станціями, або першого рейсу
  while (g && (_autoFirstRide(g.opt.ride, (g.trip?.total.s || 0) + g.opt.walkM / 1.25) || (g.trip && _autoMorning([g.trip])))) g = _ground();
  if (!g) return _outOfService(from) ? _closedHtml(from)
    : '<p class="route-note">Не знайшли, як доїхати до цієї зупинки від метро одним маршрутом</p>';
  const range = _groundRange(g);
  const metro = g.trip;
  const open = route.moreOpen;
  const seats = metro ? _seatsSummaryHtml(metro) : '';
  const toggle = metro ? `<div class="route-more${open ? ' is-open' : ''}">
      <button type="button" class="route-more-toggle" aria-expanded="${open}">
        <span>додаткова інформація</span>
        <svg class="route-exit-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>` : '';
  const metroSteps = metro && open ? `<ol class="route-steps">${metro.steps.map((st, i) => _stepHtml(st, metro, i)).join('')}</ol>` : '';
  const alts = g.alts.length
    ? `<div class="route-ground-alts"><div class="route-seat-label">інші варіанти</div>${g.alts.map(a => `<div>${escapeHtml(_optShort(a))}</div>`).join('')}</div>`
    : '';
  return `<div class="route-total">
      <div class="route-total-main">~${_groundTime(g.total.s)}</div>
      ${range ? `<div class="route-total-range">${range}</div>` : ''}
      ${_arriveHtml(g.shift + g.total.s)}
    </div>
    ${toggle}
    ${_groundNotes(metro).map(n => `<p class="route-note">${escapeHtml(n)}</p>`).join('')}
    ${metro && !open && seats ? `<div class="route-seats-summary">${seats}</div>` : ''}
    ${metroSteps}
    ${_groundHtml(g, stop)}
    ${alts}
    <p class="route-foot">${GROUND_NOTE}</p>`;
}

// ── Від зупинки наземного транспорту ─────────────────────────

/** Обрана зупинка «звідки» або null. */
function _fromStop() {
  if (route.fromStop == null) return null;
  const data = groundStopsData(() => render());
  return data?.stops[route.fromStop] || null;
}

/**
 * Найшвидший варіант від зупинки: маршрут + пішки до метро (+ метро до «куди»).
 * «найближча станція метро» — найшвидше до входу в будь-яку станцію.
 */
function _groundFrom() {
  const data = groundStopsData(() => render());
  if (!data || route.fromStop == null || !(route.to || route.toNearest)) return null;
  const now = _planNow();
  const breaks = _breaks();
  const opts = groundOptionsFrom(data, route.fromStop, {
    now,
    isOpen: slug => !!_st(slug) && (slug === route.to || !_outOfService(_st(slug))),
    openExit: _openExit,
  }).slice(0, route.toNearest ? 40 : 25);
  const planOpts = { now, override: isDevMode() && _tc ? _tc.timeOverride : null };
  const scored = [];
  for (const opt of opts) {
    let trip = null, shift = 0;
    if (route.to && opt.slug !== route.to) {
      // До метро спершу треба дістатися: поїзди — на той час
      trip = planTrip(state.stationsData, state.lineIntervals, breaks, opt.slug, route.to, { ...planOpts, exitNum: route.exit, after: opt.s });
      if (!trip || 'blocked' in trip) continue;
      trip.exitNum = route.exit || null;
      shift = untilFirstTrain(state.stationsData, trip, new Date(now.getTime() + opt.s * 1000));
    }
    scored.push(_score(opt, trip, shift));
  }
  return _pickBest(scored, o => route.toNearest ? `${_optKey(o)}|${o.slug}` : _optKey(o));
}

/** Примітки метро в маршруті із зупинкою; з автоматичним ранковим часом — «Перший поїзд…» першою. */
function _groundNotes(metro) {
  const { firstNotes, notes } = _splitFirstNotes(onlyFirstGone(metro?.notes || []), metro?.notes);
  return [...firstNotes, ...notes];
}

/** «🚎 42 → Либідська, ~12 хв» */
function _optShortFrom(sc) {
  const st = _st(sc.opt.slug)?.name || '';
  return sc.opt.ride
    ? `${_rideRefs(sc.opt.ride, KIND_ICON)} → ${st}, ~${_groundTime(sc.total.s)}${_ivTail(sc.opt.ride)}${_bridgesTail(sc.opt.ride)}`
    : `пішки → ${st}, ~${_groundTime(sc.total.s)}`;
}

/** Блок «до метро»: зупинка → маршрут у бік … → вийти → пішки до виходу метро. */
function _groundFromHtml(g, stop) {
  const data = groundStopsData();
  const { opt } = g;
  const st = _st(opt.slug);
  const station = `${_link(opt.slug, st?.name || '')}, вихід ${escapeHtml(opt.exit)}`;
  const rows = [];
  if (!opt.ride) {
    rows.push(`<li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">від зупинки <span class="route-st-name">${escapeHtml(stop.name)}</span> пішки до станції ${station}<span class="route-step-sub">~${_walkText(opt.walkM)}</span></span>
      <span class="route-step-min">${fmtMin(opt.s)} хв</span></li>`);
  } else {
    const r = opt.ride;
    const alight = data?.stops[r.alight]?.name || '';
    const walkS = opt.walkM / 1.25;
    rows.push(`<li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">очікування: ${escapeHtml(_rideRefs(r))} на зупинці <span class="route-st-name">${escapeHtml(stop.name)}</span><span class="route-step-sub">${_waitSub(r)}</span></span>
      <span class="route-step-min">~${_dur(r.wait.avg)}</span></li>`);
    rows.push(`<li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">${_rideHtml(r, alight)}</span>
      <span class="route-step-min">~${fmtMin(r.s)} хв</span></li>`);
    rows.push(`<li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">пішки до станції ${station}<span class="route-step-sub">~${_walkText(opt.walkM)}</span></span>
      <span class="route-step-min">${fmtMin(walkS)} хв</span></li>`);
  }
  return `<ol class="route-steps route-ground-steps">${rows.join('')}</ol>`;
}

function _groundFromResultHtml() {
  const stop = _fromStop();
  if (!stop) return groundStopsData(() => render()) ? '<p class="route-note">Зупинку не знайдено</p>' : '';
  const to = _st(route.to);
  if (to && isStationClosed(to)) return _closedHtml(to);
  let g = _groundFrom();
  // Метро чи транспорт уже/ще не їздять — рахуємо від першого поїзда, як і для маршруту між станціями, або першого рейсу
  while (g && (_autoFirstRide(g.opt.ride, 0) || (g.shift && _autoMorning([g.trip], g.opt.s)))) g = _groundFrom();
  if (!g) return to && _outOfService(to) ? _closedHtml(to)
    : '<p class="route-note">Не знайшли, як доїхати від цієї зупинки до метро одним маршрутом</p>';
  const range = _groundRange(g);
  const metro = g.trip;
  const open = route.moreOpen;
  const seats = metro ? _seatsSummaryHtml(metro) : '';
  const toggle = metro ? `<div class="route-more${open ? ' is-open' : ''}">
      <button type="button" class="route-more-toggle" aria-expanded="${open}">
        <span>додаткова інформація</span>
        <svg class="route-exit-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>` : '';
  const metroSteps = metro && open ? `<ol class="route-steps">${metro.steps.map((st, i) => _stepHtml(st, metro, i)).join('')}</ol>` : '';
  const alts = g.alts.length
    ? `<div class="route-ground-alts"><div class="route-seat-label">інші варіанти</div>${g.alts.map(a => `<div>${escapeHtml(_optShortFrom(a))}</div>`).join('')}</div>`
    : '';
  return `<div class="route-total">
      <div class="route-total-main">~${_groundTime(g.total.s)}</div>
      ${range ? `<div class="route-total-range">${range}</div>` : ''}
      ${_arriveHtml(g.shift + g.total.s)}
    </div>
    ${toggle}
    ${_groundNotes(metro).map(n => `<p class="route-note">${escapeHtml(n)}</p>`).join('')}
    ${_groundFromHtml(g, stop)}
    ${metro && !open && seats ? `<div class="route-seats-summary">${seats}</div>` : ''}
    ${metroSteps}
    ${metro && open ? _exitsHtml() : ''}
    ${alts}
    <p class="route-foot">${GROUND_NOTE}</p>`;
}

/** Примітка під маршрутом до зупинки. */
const GROUND_NOTE = 'Час наземного транспорту орієнтовний: інтервали, перший і останній рейс — з розкладу Київпастрансу (у маршруток розкладу немає), пішки — тротуарами. Зупинки й маршрути — міський ГІС, маршрутки й тротуари — OpenStreetMap';

/**
 * Розриви руху: з даних (service_breaks) і на час тривоги — довкола станцій,
 * закритих під час неї (alert_closures), з текстом банера тривоги.
 */
function _breaks() {
  const extra = [];
  for (const s of Object.values(state.stationsData || {})) {
    const rule = _alertRule(s);
    if (!rule) continue;
    for (const n of lineNeighbours(s)) extra.push({ between: [s.slug, n], note: rule.banner || rule.note, alert: true });
  }
  return extra.length ? [...(state.serviceBreaks || []), ...extra] : state.serviceBreaks;
}

/** «45 хв», «1 год 30 хв» (Linka 2026-12-18: довгий об'їзд — з годинами). */
const _dur = sec => {
  const m = Number(fmtMin(sec)) || 0;
  if (m < 60) return `${fmtMin(sec)} хв`;
  return [`${Math.floor(m / 60)} год`, m % 60 ? `${m % 60} хв` : ''].filter(Boolean).join(' ');
};

/** @type {{ data:any, map:Map<string, import('../domain/groundTrip.js').Bridge[]>|null }} */
let _bridgeCache = { data: null, map: null };

/**
 * Метро між А і Б не їде (розрив зеленої, тривога на червоній) — об'їзд:
 * метро до станції x, один маршрут наземного транспорту до станції y, метро до Б.
 * Закриту кінцеву точку (тривога) обходимо пішки від її виходу.
 * shift — секунди до першого поїзда, якщо метро зараз не ходить: у total їх немає.
 * @returns {{ tA:any, br:any, tB:any, shift:number, total:{s:number,lo:number,hi:number} } | null}
 */
function _detour(from, to) {
  const data = groundStopsData(() => render());
  if (!data) return null;
  const now = _planNow();
  if (_bridgeCache.data !== data || !_bridgeCache.map) {
    _bridgeCache = { data, map: groundBridges(data, { openExit: _openExit }) };
  }
  const breaks = _breaks();
  const opts = { now, override: isDevMode() && _tc ? _tc.timeOverride : null };
  const plan = (a, b, exitNum = null, after = 0) => {
    const t = planTrip(state.stationsData, state.lineIntervals, breaks, a, b, { ...opts, exitNum, after });
    if (!t || 'blocked' in t) return null;
    t.exitNum = exitNum;
    return t;
  };
  /** Через скільки секунд від «зараз» вийдемо зі станції, куди веде поїздка t (з ранковим чеканням метро). */
  const arrive = t => untilFirstTrain(state.stationsData, t, now) + t.total.s;
  const fromOk = !_outOfService(_st(from));
  const toOk = !_outOfService(_st(to));
  const cacheA = new Map(), cacheB = new Map();
  const costA = x => {
    if (x === from) return 0;
    if (!fromOk) return null;
    if (!cacheA.has(x)) {
      const t = plan(from, x);
      cacheA.set(x, t && arrive(t));
    }
    return cacheA.get(x);
  };
  const costB = y => {
    if (y === to) return 0;
    if (!toOk) return null;
    if (!cacheB.has(y)) cacheB.set(y, plan(y, to)?.total.s ?? null);
    return cacheB.get(y);
  };
  const later = s => new Date(now.getTime() + s * 1000);
  let best = null;
  for (const list of _bridgeCache.map.values()) {
    const { x, y } = list[0];
    if (!_st(x) || !_st(y)) continue;
    const a = costA(x);
    if (a == null) continue;
    const b = costB(y);
    if (b == null) continue;
    for (const road of list) {
      // У списку спершу швидші: далі не кращі, навіть якби не чекати
      if (best && a + road.s + b >= best.s) break;
      const s = a + (bridgeAt(data, road, later(a))?.s ?? Infinity) + b;
      if (s < (best?.s ?? Infinity)) best = { road, s };
    }
  }
  if (!best) return null;
  const { road } = best;
  const tA = road.x === from ? null : plan(from, road.x, road.exitX);
  const start = tA ? arrive(tA) : 0;
  const br = bridgeAt(data, road, later(start));
  if (!br) return null;
  const tB = road.y === to ? null : plan(road.y, to, route.exit, start + br.s);
  if ((road.x !== from && !tA) || (road.y !== to && !tB)) return null;
  const sum = k => (tA?.total[k] || 0) + br[k] + (tB?.total[k] || 0);
  return { tA, br, tB, shift: tA ? start - tA.total.s : 0, total: { s: sum('s'), lo: sum('lo'), hi: sum('hi') } };
}

/** Наземна частина об'їзду: вихід x → зупинка → маршрут у бік … → зупинка → вихід y (tail — крок після неї). */
function _bridgeHtml(br, fromStart, tail = '') {
  const data = groundStopsData();
  const r = br.ride;
  const board = data?.stops[r.board]?.name || '';
  const alight = data?.stops[r.alight]?.name || '';
  const sx = _st(br.x), sy = _st(br.y);
  const walkX = br.walkX / 1.25, walkY = br.walkY / 1.25;
  return `<ol class="route-steps route-ground-steps">
    <li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">${fromStart ? `${_link(br.x, sx?.name || '')}, ` : ''}вихід ${escapeHtml(br.exitX)}, пішки до зупинки <span class="route-st-name">${escapeHtml(board)}</span><span class="route-step-sub">~${_walkText(br.walkX)}</span></span>
      <span class="route-step-min">${fmtMin(walkX)} хв</span></li>
    <li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">очікування: ${escapeHtml(_rideRefs(r))}<span class="route-step-sub">${_waitSub(r)}</span></span>
      <span class="route-step-min">~${_dur(r.wait.avg)}</span></li>
    <li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">${_rideHtml(r, alight)}</span>
      <span class="route-step-min">~${fmtMin(r.s)} хв</span></li>
    <li class="route-step"><span class="route-step-dot is-walk"></span>
      <span class="route-step-text">пішки до ${_link(br.y, sy?.name || '')}, вихід ${escapeHtml(br.exitY)}<span class="route-step-sub">~${_walkText(br.walkY)}</span></span>
      <span class="route-step-min">${fmtMin(walkY)} хв</span></li>
    ${tail}
  </ol>`;
}

/** Об'їзд: час з годинами (або ∞), діапазон, примітка про розрив, метро — автобус — метро. */
/**
 * @param {boolean} alert — об'їзд через тривогу: якщо наземним транспортом на інший
 *   берег (мости), замість часу «∞», нижче діапазон (Linka 2026-12-18, «чорний гумор»)
 */
function _detourHtml(d, note, alert = false) {
  const infinite = alert && stationBank(d.br.x) !== stationBank(d.br.y);
  const open = route.moreOpen;
  const toggle = d.tA || d.tB ? `<div class="route-more${open ? ' is-open' : ''}">
      <button type="button" class="route-more-toggle" aria-expanded="${open}">
        <span>додаткова інформація</span>
        <svg class="route-exit-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>` : '';
  // «куди» — адреса: далі пішки від виходу, як і без об'їзду
  const walkS = _addrWalkS();
  const metro = (t, last = false) => !t ? '' : open
    ? `<ol class="route-steps">${t.steps.map((st, i) => _stepHtml(st, t, i)).join('')}${last ? _addrStepHtml() : ''}</ol>`
    : `<div class="route-seats-summary">${_seatsSummaryHtml(t)}${last ? _addrWalkHtml() : ''}</div>`;
  const { firstNotes, notes } = _splitFirstNotes(onlyFirstGone([...new Set([...(d.tA?.notes || []), ...(d.tB?.notes || [])])]), d.tA?.notes);
  const lo = _dur(d.total.lo + walkS), hi = _dur(d.total.hi + walkS);
  return `<div class="route-total">
      <div class="route-total-main${infinite ? ' route-total-inf' : ''}">${infinite ? '∞' : `~${_dur(d.total.s + walkS)}`}</div>
      ${lo !== hi ? `<div class="route-total-range">від ${lo} до ${hi}, залежно від ${d.tA || d.tB ? 'поїздів і ' : ''}транспорту</div>` : ''}
      ${infinite ? '' : _arriveHtml(d.shift + d.total.s + walkS)}
    </div>
    ${firstNotes.map(n => `<p class="route-note">${escapeHtml(n)}</p>`).join('')}
    <p class="route-note">${escapeHtml(note)}</p>
    ${toggle}
    ${notes.map(n => `<p class="route-note">${escapeHtml(n)}</p>`).join('')}
    ${metro(d.tA)}
    ${_bridgeHtml(d.br, !d.tA, d.tB ? '' : _addrStepHtml())}
    ${metro(d.tB, true)}
    ${open && d.tB ? _exitsHtml() : ''}
    <p class="route-foot">${GROUND_NOTE}</p>`;
}

/** Відрізки маршруту: А→Б або, із третьою точкою, А→через і через→Б. */
function _legs() {
  const opts = { now: _planNow(), override: isDevMode() && _tc ? _tc.timeOverride : null };
  const plan = (a, b, exitNum) => {
    const t = planTrip(state.stationsData, state.lineIntervals, _breaks(), a, b, { ...opts, exitNum });
    // Обраний вихід цього відрізка — для підказок «ближче до виходу N»
    if (t && !('blocked' in t)) t.exitNum = exitNum || null;
    return t;
  };
  return route.viaOn && route.via
    ? [plan(route.from, route.via, null), plan(route.via, route.to, route.exit)]
    : [plan(route.from, route.to, route.exit)];
}

/**
 * «від X до Y хв, залежно від поїздів». Без поїздки (лише перехід між сусідніми станціями,
 * напр. Золоті ворота – Театральна) про поїзди не пишемо (Linka); однаковий час — без діапазону.
 */
function _rangeText(legs, lo, hi) {
  const rides = legs.some(t => t.steps.some(st => st.kind === 'ride'));
  if (!rides || lo === hi) return ''; // без поїздки (лише переходи) — досить «~N хв»
  return `від ${lo} до ${hi} хв, залежно від поїздів`;
}

/** Текст без тегів і HTML-сутностей — для картинки. */
const _plain = html => String(html).replace(/<[^>]*>/g, '')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Блоки «пересядьте тут» / «вийдіть тут» для картинки. */
function _shareStops(legs) {
  return legs.flatMap(t => t.steps.flatMap((st, i) => {
    if (st.kind !== 'ride') return [];
    const next = t.steps[i + 1];
    const groups = _seatGroups(st, next, t).map(g => ({ label: g.label, positions: g.positions.slice(0, 2) }));
    if (!groups.length) return [];
    return [{
      action: next?.kind === 'transfer' ? 'пересядьте тут' : 'вийдіть тут',
      name: _st(st.to)?.name || '',
      color: lineTextColor(LINE_COLOR[st.line] || ''),
      groups,
    }];
  }));
}

/** Кроки метро (розгорнута «додаткова інформація») для картинки. */
function _shareSteps(legs) {
  return legs.flatMap(t => t.steps.map((st, i) => {
    const parts = _stepParts(st, t);
    return {
      text: _plain(parts.text),
      subs: [...parts.sub.matchAll(/<span[^>]*>(.*?)<\/span>/g)].map(m => _plain(m[1])),
      min: parts.min,
      color: parts.lineColor,
      groups: st.kind === 'ride'
        ? _seatGroups(st, t.steps[i + 1], t).map(g => ({ label: g.label, positions: g.positions.slice(0, 2) }))
        : [],
      pillColor: lineTextColor(LINE_COLOR[st.line] || ''),
    };
  }));
}

/** «вихід 6, вул. Хорива» — обраний вихід станції «куди». */
function _shareExit(slug, num) {
  if (!num) return '';
  const first = (_exitText(_st(slug), num).split(/<br\s*\/?>/i)[0] || '').replace(/<[^>]*>/g, '').trim();
  return `вихід ${num}${first ? `, ${first}` : ''}`;
}

/**
 * Картка наземного відрізка на картинці: рядок над (де сісти), головний (вид, номер, напрямок),
 * рядок під (скільки зупинок, де вийти).
 * @param {any} g  результат _ground() / _groundFrom()
 * @param {any} stop  обрана зупинка
 * @param {boolean} fromStop  зупинка — «звідки»
 */
function _shareGround(g, stop, fromStop) {
  const data = groundStopsData();
  const { opt } = g;
  const stName = _st(opt.slug)?.name || '';
  const r = opt.ride;
  const q = t => `«${t}»`;
  if (fromStop) {
    const station = `станції ${stName}, вихід ${opt.exit}`;
    if (!r) return { pre: '', main: '', post: `від зупинки ${q(stop.name)} пішки ~${_walkText(opt.walkM)} до ${station}` };
    const alight = data?.stops[r.alight]?.name || '';
    return {
      pre: `на зупинці ${q(stop.name)}`,
      main: r.group ? _rideRefs(r) : `${KIND_NAME[r.kind] || ''} ${r.ref} у бік ${q(r.to)}`.trim(),
      post: `${r.stops} ${_zupynok(r.stops)}, вийдіть на зупинці ${q(alight)}, пішки ~${_walkText(opt.walkM)} до ${station}`,
    };
  }
  const from = `${g.trip ? '' : `${stName}, `}вихід ${opt.exit}`;
  if (!r) return { pre: '', main: '', post: `${from}, пішки ~${_walkText(opt.walkM)} до зупинки ${q(stop.name)}` };
  const board = data?.stops[r.board]?.name || '';
  return {
    pre: `${from}, пішки ~${_walkText(opt.walkM)} до зупинки ${q(board)}`,
    main: r.group ? _rideRefs(r) : `${KIND_NAME[r.kind] || ''} ${r.ref} у бік ${q(r.to)}`.trim(),
    post: `${r.stops} ${_zupynok(r.stops)}, вийдіть на зупинці ${q(stop.name)}`,
  };
}

/** Картинка маршруту із зупинкою наземного транспорту. null — нема результату. */
function _shareGroundData() {
  const fromStop = route.fromStop != null;
  const stop = fromStop ? _fromStop() : _stop();
  if (!stop || route.pick) return null;
  const g = fromStop ? _groundFrom() : _ground();
  if (!g) return null;
  const legs = g.trip ? [g.trip] : [];
  const r = g.opt.ride;
  const cond = _bridgesIf(r);
  const kind = r ? KIND_NAME[r.kind] || '' : '';
  const muted = 'var(--text-muted)';
  const col = slug => lineTextColor(stationColor(_st(slug)));
  // «найближча станція метро» — на картинці конкретна станція, до якої веде маршрут
  const toSlug = fromStop ? (route.to || g.opt.slug) : route.to;
  const points = fromStop
    ? [{ label: 'звідки', name: stop.name, color: muted }, { label: 'куди', name: _st(toSlug)?.name || '', color: col(toSlug) }]
    : [{ label: 'звідки', name: _st(route.from)?.name || '', color: col(route.from) }, { label: 'куди', name: stop.name, color: muted }];
  return {
    points,
    total: `~${_groundTime(g.total.s)}`,
    range: _groundRange(g),
    // Час підписаний як орієнтовний: у розкладі наземного транспорту лише інтервали й крайні рейси
    notes: [..._groundNotes(g.trip), cond && `${r.group ? 'Транспорт' : `${kind.charAt(0).toUpperCase()}${kind.slice(1)} ${r.ref}`}: ${cond}`, GROUND_SHARE_NOTE].filter(Boolean),
    exit: fromStop && route.to ? _shareExit(route.to, route.exit) : '',
    stops: _shareStops(legs),
    more: route.moreOpen && legs.length ? { dist: [], steps: _shareSteps(legs) } : null,
    ground: _shareGround(g, stop, fromStop),
    groundFirst: fromStop,
  };
}

const GROUND_SHARE_NOTE = 'Час наземного транспорту орієнтовний';

/** Дані для картинки «поділитися»: те саме, що в короткому вигляді шторки. null — нема результату. */
function _shareData() {
  if (route.toStop != null || route.fromStop != null) return _shareGroundData();
  if (route.pick || !route.from || !route.to || (route.viaOn && !route.via)) return null;
  const legs = _legs();
  if (legs.some(t => !t || 'blocked' in t)) return null;
  const sum = k => legs.reduce((n, t) => n + t.total[k], _addrWalkS());
  const col = slug => lineTextColor(stationColor(_st(slug)));
  const points = [['звідки', route.from], ['через', route.viaOn ? route.via : null], ['куди', route.to]]
    .filter(([, slug]) => slug)
    .map(([label, slug]) => ({ label, name: label === 'куди' && route.toAddr ? route.toAddr.label : _st(slug)?.name || '', color: col(slug) }));
  // Розгорнуто «додаткова інформація» — на картинці теж повний вигляд (Linka)
  const more = route.moreOpen ? {
    dist: distanceLines(_withAddrWalk(sumDistances(legs.map((t, i) => tripDistances(state.stationsData, t, i === legs.length - 1 ? route.exit : null))))),
    steps: _shareSteps(legs),
  } : null;
  return {
    more,
    points,
    total: `~${fmtMin(sum('s'))} хв`,
    range: _rangeText(legs, fmtMin(sum('lo')), fmtMin(sum('hi'))),
    notes: [_addrWalkText(), ...Object.values(_splitFirstNotes(onlyFirstGone([...new Set(legs.flatMap(t => t.notes || []))]), legs[0]?.notes)).flat()].filter(Boolean),
    exit: _shareExit(route.to, route.exit),
    stops: _shareStops(legs),
    ground: null,
    groundFirst: false,
  };
}

async function _share() {
  const data = _shareData();
  if (!data) return;
  const { shareRouteImage } = await import('./routeShare.js');
  const end = (slug, stop) => slug || (stop != null ? `z${stop}` : 'naiblyzhcha');
  const name = `marshrut-${end(route.from, route.fromStop)}-${end(route.to, route.toStop)}`;
  await shareRouteImage(data, name.replace(/[^\w-]+/g, '_'));
}

function _resultHtml() {
  if (route.toStop != null) return route.pick || !route.from ? '' : _groundResultHtml();
  if (route.fromStop != null) return route.pick || !(route.to || route.toNearest) ? '' : _groundFromResultHtml();
  if (route.pick || !route.from || !route.to || (route.viaOn && !route.via)) return '';
  const points = [route.from, route.viaOn ? route.via : null, route.to].filter(Boolean).map(_st);
  const closed = points.find(isStationClosed) || points.find(_outOfService);
  // Закрита на час тривоги кінцева — об'їзд наземним транспортом (Linka 2026-12-18)
  const alertRule = closed && !route.viaOn && !isStationClosed(closed) ? _alertRule(closed) : null;
  if (closed && !alertRule) return _closedHtml(closed);
  if (alertRule) {
    // Метро вже чи ще зачинене — рахуємо на ранок, як і без тривоги
    const plain = planTrip(state.stationsData, state.lineIntervals, state.serviceBreaks, route.from, route.to, { now: _planNow() });
    if (plain && !('blocked' in plain) && _autoMorning([plain])) return _resultHtml();
    const d = _detour(route.from, route.to);
    // Автобуси через міст уже чи ще не їздять: на ранок не перемикаємо, метро відкриється з відбоєм
    const w = d?.br.ride.wait;
    return d && !(w.first && w.avg * 1000 > ALERT_AHEAD_MS) ? _detourHtml(d, alertRule.banner || alertRule.note, true) : _closedHtml(closed);
  }

  const legs = _legs();
  if (legs.some(t => !t)) return '';
  // Після перемикання на ранок рахуємо все спочатку: з новим часом інша й дія тривоги
  if (!legs.some(t => 'blocked' in t) && _autoMorning(legs)) return _resultHtml();
  const blocked = legs.find(t => 'blocked' in t);
  if (blocked) {
    // Розрив руху — об'їзд наземним транспортом (лише для маршруту без «через»)
    const d = route.viaOn ? null : _detour(route.from, route.to);
    // Першим може бути й автобус — тоді ранок за його першим рейсом або за першим поїздом після нього
    const metro = d && (d.tA || d.tB);
    if (d && _autoFirstRide(d.br.ride, (d.tA?.total.s || 0) + d.br.walkX / 1.25)) return _resultHtml();
    if (metro && _autoMorning([metro])) return _resultHtml();
    return d ? _detourHtml(d, blocked.blocked, _breaks().some(b => b.alert)) : `<p class="route-note">${escapeHtml(blocked.blocked)}</p>`;
  }

  if (!route.viaOn) rememberRoute(route.from, route.to);   // для «Недавніх» у пошуку
  const walkS = _addrWalkS();
  const sum = k => legs.reduce((n, t) => n + t.total[k], walkS);
  const lo = fmtMin(sum('lo')), hi = fmtMin(sum('hi'));
  const { firstNotes, notes } = _splitFirstNotes(onlyFirstGone([...new Set(legs.flatMap(t => t.notes || []))]), legs[0]?.notes);
  const dist = _withAddrWalk(sumDistances(legs.map((t, i) => tripDistances(state.stationsData, t, i === legs.length - 1 ? route.exit : null))));
  const seats = legs.map(t => _seatsSummaryHtml(t)).join('');
  // Згорнуто (Linka): лише час і де стати в поїзді — «пересядьте тут» / «вийдіть тут».
  // «додаткова інформація» — одразу під діапазоном часу (Linka); повертає повний вигляд: відстані, кроки з вагоном і дверима, вибір виходу.
  const open = route.moreOpen;
  const toggle = `<div class="route-more${open ? ' is-open' : ''}">
      <button type="button" class="route-more-toggle" aria-expanded="${open}">
        <span>додаткова інформація</span>
        <svg class="route-exit-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>`;
  const steps = legs.map(t => t.steps.map((st, i) => _stepHtml(st, t, i)).join('')).join('') + _addrStepHtml();
  return `<div class="route-total">
      <div class="route-total-main">~${fmtMin(sum('s'))} хв</div>
      ${_rangeText(legs, lo, hi) ? `<div class="route-total-range">${_rangeText(legs, lo, hi)}</div>` : ''}
      ${_arriveHtml(untilFirstTrain(state.stationsData, legs[0], _planNow()) + sum('s'))}
    </div>
    ${firstNotes.map(n => `<p class="route-note">${escapeHtml(n)}</p>`).join('')}
    ${toggle}
    ${open ? `<div class="route-dist">${distanceLines(dist).map(l => `<div>${l}</div>`).join('')}</div>` : ''}
    ${notes.map(n => `<p class="route-note">${escapeHtml(n)}</p>`).join('')}
    ${open || !seats ? '' : `<div class="route-seats-summary">${seats}${_addrWalkHtml()}</div>`}
    ${open ? `<ol class="route-steps">${steps}</ol>
    ${_exitsHtml()}
    <p class="route-foot">${escapeHtml(_footNote())}</p>` : ''}`;
}

export function render() {
  const body = $body();
  if (!body) return;
  const picking = route.pick
    ? `<div class="route-pick">
        <div class="route-pick-list search-results">${_pickListHtml('')}</div>
      </div>`
    : '';
  // Спершу результат: він може сам перемкнути «коли» на ранок
  _dropOldAutoWhen();
  const result = _resultHtml();
  const shareBtn = sheet?.querySelector('#routeShare');
  if (shareBtn) shareBtn.hidden = !_shareData();
  body.innerHTML = `
    <div class="route-ends">
      <div class="route-ends-col">${_endHtml('from')}${route.viaOn ? `<div class="route-end-row">${_endHtml('via')}<button type="button" class="route-end-act route-via-remove" aria-label="Прибрати проміжну станцію">✕</button></div>` : ''}${route.viaOn || !route.moreOpen || route.toStop != null || route.fromStop != null ? _endHtml('to') : `<div class="route-end-row">${_endHtml('to')}<button type="button" class="route-end-act route-via-add" aria-label="Заїхати по дорозі: додати проміжну станцію">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        </button></div>`}</div>
      <button type="button" class="route-swap" aria-label="Поміняти місцями">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/></svg>
      </button>
    </div>
    ${route.pick ? '' : _whenHtml()}
    ${picking}
    <div class="route-result">${result}</div>
    ${isDevMode() && !route.pick ? '<div id="routeDev" class="route-dev"></div>' : ''}`;
  // __PLAY_BUILD__ — див. features/devHooks.js
  if (!__PLAY_BUILD__ && isDevMode() && !_tc) {
    import('./devmode/timeConfirm.js')
      .then(m => { _tc = m; render(); })
      .catch(err => console.warn('[route] підтвердження часу не завантажилось:', err));
  }
  const steps = body.querySelector('.route-steps');
  if (isDevMode() && _tc && steps && route.toStop == null && route.fromStop == null) {
    const lineColor = lineTextColor(stationColor(_st(route.to)));
    _tc.attachTimeConfirm(steps, lineColor, render);
  }
  if (!__PLAY_BUILD__ && isDevMode() && !route.pick) {
    import('./devmode/stopwatch.js')
      .then(m => {
        m.setRouteSource(currentRoute, render);
        m.renderStopwatchPanel(/** @type {HTMLElement} */ (body.querySelector('#routeDev')));
      })
      .catch(err => console.warn('[route] секундомір не завантажився:', err));
  }
}

/** Клавіатура не має ховати список станцій (як у пошуку). */
function _adaptToKeyboard() {
  _vpCleanup?.();
  _vpCleanup = null;
  const vv = window.visualViewport;
  if (!vv || !sheet) return;
  const onResize = () => {
    sheet.style.maxHeight = `${vv.height * 0.92}px`;
    sheet.style.bottom = `${Math.max(0, window.innerHeight - (vv.offsetTop ?? 0) - vv.height)}px`;
  };
  onResize();
  vv.addEventListener('resize', onResize);
  vv.addEventListener('scroll', onResize);
  _vpCleanup = () => {
    vv.removeEventListener('resize', onResize);
    vv.removeEventListener('scroll', onResize);
    if (sheet) { sheet.style.bottom = ''; sheet.style.maxHeight = ''; }
  };
}
