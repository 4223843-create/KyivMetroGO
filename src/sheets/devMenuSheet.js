// ══ МЕНЮ РОЗРОБНИКА ══
// Окрема повноекранна шторка, доступна плаваючою кнопкою зверху карти
// (лише коли Dev Mode активний). Розділи — за тим, навіщо меню відкрили:
//   Перевірити        — список станцій; у станції по вестибюлях і виходах усе, що
//                       там звірити: сумнівне, вагони й двері, таблички, нотатки
//                       (domain/devChecklist.js)
//   Записи            — беклог і нотатки
//   Емуляція          — підставні стани (features/devEmulation.js)
//   Хмара             — синхронізація; стан або форма входу — вгорі шторки
// Фільтр лінії спільний для перших двох. Усередині розділу — чипи, а не
// вкладені розділи. Розділи згорнуті, доки їх не розгорнуть (стан у Storage).

import { state }   from '../core/state.js';
import { bus }     from '../core/eventBus.js';
import { STORAGE_KEYS, Storage } from '../core/storage.js';
import { LINE_COLOR } from '../core/constants.js';
import { stationChecklist, rowState, rowIssues } from '../domain/devChecklist.js';
import { buildGraph, suggestNext, dwellMin } from '../domain/nextStations.js';
import { appNow }  from '../core/clock.js';
import { showSheet, hideSheet, registerSheetRestore } from '../ui/sheetNav.js';
import { getPositionDescriptorsForStation } from './renderStation.js';
import {
  renderDevAuthSection, getAllDevNotes, getAllStationNotes,
  getDevBacklog, setDevBacklog, isVerified,
  setDevNote, setStationNote,
  getCheckedSigns, toggleCheckedSign, setExitsCatalogVerified, getConfirmationData,
} from '../features/devmode.js';
import { escapeHtml, richText } from '../ui/html.js';


// ── Стан кнопок видалення нотаток ─────────────────────────────────────────
// _expandedRows: стрілку натиснуто → видно кнопку «Видалити»
// _pendingDeletes: «Видалити» натиснуто → кнопка стала «Скасувати», таймер іде
const DELETE_CONFIRM_MS = 4000;
const _pendingDeletes   = new Map(); // deleteId → timerId
const _expandedRows     = new Set(); // deleteId рядків зі стрілкою у відкритому стані

// Обрана лінія й чипи — живуть між відкриттями шторки, але не між запусками
let _line      = '';
let _checkFilter = 'issues'; // id з CHECK_FILTERS
let _checkByName = false;    // сортування: за абеткою чи де найбільше проблем
let _checkOrder  = null;     // slug[] — порядок не стрибає, поки ставлять позначки
let _openStation = '';       // slug розгорнутої станції — одна за раз
let _noteKind  = '';          // '' | 'station' | 'exit'
let _nextFrom   = '';       // slug станції, від якої показано «Куди далі»
let _nextBudget = 60;       // хвилин: дорога й перевірка

/** Станції обраної лінії за абеткою: [slug, station][]. */
function _stations() {
  return Object.entries(state.stationsData || {})
    .filter(([, s]) => !_line || s.line === _line)
    .sort(([, a], [, b]) => a.name.localeCompare(b.name, 'uk'));
}

/**
 * Ряд чипів-фільтрів. Обробник один на контейнер, тож перемальовувати можна скільки завгодно.
 * @param {{id:string, label:string, count:number}[]} chips
 */
function _renderChips(container, chips, active, onPick) {
  container.innerHTML = chips.map(c =>
    `<button type="button" class="dev-chip${c.id === active ? ' is-active' : ''}" data-chip="${c.id}" aria-pressed="${c.id === active}">` +
    `${c.label} <span class="dev-chip-count">${c.count}</span></button>`).join('');
  container.onclick = e => {
    const chip = e.target.closest('.dev-chip');
    if (chip) onPick(chip.dataset.chip);
  };
}

/** Витягає рядкове значення нотатки з об'єкта або legacy-рядка. */
function _noteText(raw) {
  if (!raw) return '';
  if (typeof raw === 'string') return raw;
  if (raw.d) return '';
  return raw.v ?? '';
}

/** Таймстамп останнього редагування нотатки (0 для legacy). */
function _noteTs(raw) {
  if (!raw || typeof raw === 'string') return 0;
  return raw.t ?? 0;
}

// ── Записи: нотатки ───────────────────────────────────────────────────────
/** Нотатки станцій обраної лінії. */
function _stationNotes() {
  const notes = [];
  for (const [slug, raw] of Object.entries(getAllStationNotes())) {
    const text    = _noteText(raw);
    const station = state.stationsData?.[slug];
    if (!text || !station || (_line && station.line !== _line)) continue;
    notes.push({ kind: 'station', deleteId: 'sn-' + slug, slug, text: station.name, extra: text, ts: _noteTs(raw) });
  }
  return notes;
}

/** Нотатки виходів обраної лінії: один запис — один вихід. */
function _exitNotes() {
  const notes = [];
  for (const [slug, positions] of Object.entries(getAllDevNotes())) {
    const station = state.stationsData?.[slug];
    if (!station || (_line && station.line !== _line)) continue;
    const descriptors = getPositionDescriptorsForStation(station, LINE_COLOR[station.line] || '#888888');

    for (const [posIdx, raw] of Object.entries(positions)) {
      const text = _noteText(raw);
      if (!text) continue;
      // Ключ — devRowKey рядка; числовий — старий запис, який не вдалося перевести
      const d = descriptors.find(x => x.key === posIdx) ?? descriptors[Number(posIdx)];
      if (!d) continue;
      notes.push({
        kind: 'exit', deleteId: 'en-' + slug + '-' + posIdx, slug, posIdx,
        text: [station.name, d.dirFrom, d.exitLabel].filter(Boolean).join(' · '),
        extra: text, ts: _noteTs(raw),
      });
    }
  }
  return notes;
}

/** Усі нотатки одним списком, нові вгорі; чипи — станції чи виходи. */
function _renderNotes(sheet) {
  const ofStations = _stationNotes();
  const ofExits    = _exitNotes();
  const all        = [...ofStations, ...ofExits];
  _renderChips(sheet.querySelector('#devNoteChips'), [
    { id: '',        label: 'Усі',     count: all.length },
    { id: 'station', label: 'Станції', count: ofStations.length },
    { id: 'exit',    label: 'Виходи',  count: ofExits.length },
  ], _noteKind, id => { _noteKind = id; _renderNotes(sheet); });

  const container = sheet.querySelector('#devMenuNotes');
  const shown = all.filter(n => !_noteKind || n.kind === _noteKind).sort((a, b) => b.ts - a.ts);
  if (!shown.length) {
    container.innerHTML = '<div class="dev-menu-empty">Нотаток немає</div>';
    return;
  }
  container.innerHTML = shown.map(n => _noteRowHtml({
    ...n, expanded: _expandedRows.has(n.deleteId), pending: _pendingDeletes.has(n.deleteId),
  })).join('');

  _bindRowClicks(container, '.dev-menu-row');
  _bindNoteRowControls(container, (deleteId, slug, posIdx) => {
    if (posIdx === undefined) setStationNote(slug, '', false);
    else setDevNote(slug, posIdx, '');
  }, () => _renderNotes(sheet));
}

// ── Перевірити ────────────────────────────────────────────────────────────
// Чипи відбирають станції; у розгорнутій станції завжди видно все.
// n — скільки на станції того, що відбирає чип (0 — станцію не показуємо);
// за цим числом і сортуємо, а за рівних — за обсягом усієї роботи.
const _workLeft = e => e.issues + e.unverified + e.signsLeft;
const CHECK_FILTERS = [
  { id: 'issues', label: 'Проблемні',      n: e => e.issues },
  { id: 'rows',   label: 'Вагони й двері', n: e => e.unverified },
  { id: 'signs',  label: 'Таблички',       n: e => e.signsLeft },
  { id: 'notes',  label: 'Нотатки',        n: e => e.notes },
];

/** Усе, що відомо про станцію для перевірки. */
function _stationEntry(slug, station) {
  const list   = stationChecklist(station);
  const signs  = getCheckedSigns(slug, list.signKeys);
  const savedNotes = getAllDevNotes()[slug] || {};
  // Вагони й двері в меню лише рахуємо: підтверджують їх у картці станції
  const rows = getPositionDescriptorsForStation(station, LINE_COLOR[station.line] || '#888888').map((d, i) => ({
    verified: isVerified(slug, d.key), state: rowState(getConfirmationData(slug, d.key)),
    note: _noteText(savedNotes[d.key] ?? savedNotes[i]),
  }));
  // Проблеми: сумнівне в даних + рядки вагонів і дверей без перевірки, «−» чи «±»
  const rowIssue = rowIssues(rows.map(r => r.state));
  const note = _noteText(getAllStationNotes()[slug]);
  return {
    slug, station, list, signs, rows, note, rowIssue,
    issues:     list.issues + rowIssue.total,
    unverified: rows.filter(r => !r.verified).length,
    signsLeft:  list.signKeys.length - signs.done.length,
    notes:      rows.filter(r => r.note).length + (note ? 1 : 0),
  };
}

function _renderCheck(sheet) {
  const entries = _stations().map(([slug, station]) => _stationEntry(slug, station));
  _renderChips(sheet.querySelector('#devCheckChips'),
    CHECK_FILTERS.map(f => ({ id: f.id, label: f.label, count: entries.filter(f.n).length })),
    _checkFilter, id => { _checkFilter = id; _openStation = ''; _checkOrder = null; _renderCheck(sheet); });

  // Розгорнута станція лишається, навіть коли на ній щойно перевірили останнє
  const { n } = CHECK_FILTERS.find(f => f.id === _checkFilter);
  // entries вже за абеткою, а sort стабільний
  _checkOrder ??= (_checkByName ? entries
    : [...entries].sort((a, b) => n(b) - n(a) || _workLeft(b) - _workLeft(a))).map(e => e.slug);
  const shown = entries.filter(e => n(e) || e.slug === _openStation)
    .sort((a, b) => _checkOrder.indexOf(a.slug) - _checkOrder.indexOf(b.slug));

  const sortBtn = sheet.querySelector('#devCheckSort');
  sortBtn.textContent = _checkByName ? '⇅ За абеткою' : '⇅ Спершу найпроблемніші';
  sortBtn.onclick = () => { _checkByName = !_checkByName; _checkOrder = null; _renderCheck(sheet); };

  const container = sheet.querySelector('#devMenuCheck');
  const nextHtml = _nextFrom ? _nextHtml(n) : '';
  container.innerHTML = shown.map(e => _checkStationHtml(e, e.slug === _nextFrom ? nextHtml : ''))
    .join('') || '<div class="dev-menu-empty">Тут порожньо</div>';

  container.onclick = e => {
    const el   = e.target.closest('[data-act]');
    const slug = el?.closest('.dev-check-station')?.dataset.slug;
    if (!slug) return;
    const { act, key } = el.dataset;
    if (act === 'next') _nextFrom = _nextFrom === slug ? '' : slug;
    if (act === 'budget') _nextBudget = Number(el.dataset.min);
    if (act === 'go') {
      const to = el.dataset.to;
      _openStation = to;
      _nextFrom = '';
      // Станція іншої лінії під фільтром не видна — показуємо всі лінії
      if (_line && state.stationsData[to]?.line !== _line) {
        _line = '';
        _checkOrder = null;
        sheet.querySelectorAll('#devLineFilter .search-line-btn')
          .forEach(b => b.classList.toggle('is-active', b.dataset.line === ''));
      }
      _renderCheck(sheet);
      container.querySelector('.is-open')?.scrollIntoView({ block: 'start' });
      return;
    }
    // Картка під меню: меню закриваємо, інакше вже відкрита картка лишиться під ним
    if (act === 'card') { hideSheet(sheet, { onClosed: () => bus.emit('station:open', { slug }) }); return; }
    if (act === 'sign') toggleCheckedSign(slug, key, stationChecklist(state.stationsData[slug]).signKeys);
    if (act === 'signs') setExitsCatalogVerified(slug);
    if (act === 'toggle') _openStation = _openStation === slug ? '' : slug;
    if (act === 'toggle' || act === 'card') _nextFrom = '';
    _renderCheck(sheet);
    // Попередня розгорнута станція згорнулася — вертаємо обрану на видноту
    if (act === 'toggle' && _openStation) container.querySelector('.is-open')?.scrollIntoView({ block: 'start' });
  };
}

/** Текст із stations.json в один рядок. */
const _oneLine  = text => richText(text).replace(/<br>/g, ' / ');
const _noteHtml = text => (text ? `<div class="dev-menu-row-extra">${escapeHtml(text)}</div>` : '');
const _warnHtml = text => (text ? `<div class="dev-check-warn">${_oneLine(text)}</div>` : '');

/** Що лишилось на станції, одним рядком. */
const _summary = e => [
  e.issues && `проблеми ${e.issues}`,
  e.unverified && `вагони й двері ${e.unverified}`,
  e.signsLeft && `таблички ${e.signsLeft}`,
  e.notes && `нотатки ${e.notes}`,
].filter(Boolean).join(' · ') || 'усе перевірено';

function _checkStationHtml(e, nextHtml = '') {
  const open  = e.slug === _openStation;
  const total = e.list.signKeys.length;
  const summary = _summary(e);

  return `<div class="dev-check-station${open ? ' is-open' : ''}" data-slug="${escapeHtml(e.slug)}">
    <div class="dev-check-headrow">
      <button type="button" class="dev-check-head" data-act="card">
        <span class="dev-check-dot" style="background:${LINE_COLOR[e.station.line] || '#888888'}"></span>
        <span class="dev-check-name">${escapeHtml(e.station.name)}<span class="dev-check-summary">${summary}</span></span>
      </button>
      <button type="button" class="dev-check-toggle" data-act="toggle" aria-expanded="${open}" aria-label="Що перевірити">${CHEVRON_SVG}</button>
    </div>
    ${open ? `<div class="dev-check-body">
      ${e.list.closed ? _warnHtml('Станція тимчасово не працює') : ''}${_warnHtml(e.list.suspect)}${_noteHtml(e.note)}
      ${e.list.vestibules.map(v => _checkVestibuleHtml(v, e)).join('')}
      ${e.signs.old && e.signsLeft ? `<p class="dev-check-old">Раніше ви позначили ${e.signs.old} з ${total} табличок без номерів виходів</p>` : ''}
      <div class="dev-check-actions">
        <button type="button" class="dev-emu-btn" data-act="card">Відкрити картку</button>
        ${e.signsLeft ? '<button type="button" class="dev-emu-btn" data-act="signs">Усі таблички перевірено</button>' : ''}
        <button type="button" class="dev-emu-btn" data-act="next" aria-expanded="${_nextFrom === e.slug}">Далі</button>
      </div>
      ${nextHtml}
    </div>` : ''}
  </div>`;
}

// ── Куди далі ──
// Від розгорнутої станції: найближча, де є що перевірити, де найбільше роботи
// і кілька поспіль. Роботою вважаємо те, що відбирає обраний чип; фільтр
// лінії не діє — їхати можна куди завгодно.
const NEXT_BUDGETS = [{ min: 15, label: '15 хв' }, { min: 30, label: '30 хв' }, { min: 60, label: '1 год' },
  { min: 120, label: '2 год' }, { min: 180, label: '3 год' }];

const _transfersText = n => (n === 0 ? 'без пересадок' : n === 1 ? '1 пересадка' : `${n} пересадки`);
const _tripText = p => [`~${p.trip.min} хв у дорозі`, _transfersText(p.trip.transfers),
  p.trip.viaBreak && 'частину шляху наземним транспортом', `${p.dwell} хв на станції`].filter(Boolean).join(' · ');

function _nextHtml(n) {
  const stations = state.stationsData || {};
  const entries = new Map(Object.entries(stations).map(([slug, st]) => [slug, _stationEntry(slug, st)]));
  const now = appNow();
  const { nearest, most, chain } = suggestNext({
    graph: buildGraph(stations, state.serviceBreaks),
    from: _nextFrom, budget: _nextBudget,
    work: slug => n(entries.get(slug)),
    skip: slug => !!stations[slug]?.temporarily_closed,
    dwell: (slug, atMin) => dwellMin(state.lineIntervals?.[stations[slug].line], new Date(now.getTime() + atMin * 60000)),
  });

  const dot = slug => `<span class="dev-check-dot" style="background:${LINE_COLOR[stations[slug].line] || '#888888'}"></span>`;
  const option = (title, p) => p && `<button type="button" class="dev-next-option" data-act="go" data-to="${escapeHtml(p.slug)}">
      <span class="dev-next-title">${title}</span>
      <span class="dev-next-station">${dot(p.slug)}${escapeHtml(stations[p.slug].name)}</span>
      <span class="dev-next-meta">${_tripText(p)}<br>${_summary(entries.get(p.slug))}</span>
    </button>`;
  const chainHtml = chain && `<div class="dev-next-option">
      <span class="dev-next-title">Кілька поспіль</span>
      ${chain.stops.map(p => `<button type="button" class="dev-next-stop" data-act="go" data-to="${escapeHtml(p.slug)}">${dot(p.slug)}<span>${escapeHtml(stations[p.slug].name)}<span class="dev-next-meta">${_summary(entries.get(p.slug))}</span></span></button>`).join('')}
      <span class="dev-next-meta">~${chain.min} хв: ${chain.ride} у дорозі, ${chain.dwell} на станціях${chain.stops.some(p => p.trip.viaBreak) ? ' · частину шляху наземним транспортом' : ''}</span>
    </div>`;
  const options = [option('Найближча', nearest), option('Найбільше роботи', most), chainHtml].filter(Boolean).join('');

  return `<div class="dev-next">
    <div class="dev-check-kind">Скільки їхати</div>
    <div class="dev-chips">${NEXT_BUDGETS.map(b =>
      `<button type="button" class="dev-chip${b.min === _nextBudget ? ' is-active' : ''}" data-act="budget" data-min="${b.min}" aria-pressed="${b.min === _nextBudget}">${b.label}</button>`).join('')}</div>
    ${options || `<div class="dev-menu-empty">За ${NEXT_BUDGETS.find(b => b.min === _nextBudget)?.label} нікуди не доїхати, оберіть більше часу</div>`}
  </div>`;
}

/**
 * Вестибюль: таблички його виходів. Вагони й двері тут не показуємо —
 * їх підтверджують у картці станції (туди веде назва станції).
 */
function _checkVestibuleHtml(v, e) {
  const mark = done => `<span class="dev-check-mark${done ? ' is-done' : ''}">${DEV_CHECK_SVG}</span>`;

  const signs = v.signs.map(s => {
    const done = e.signs.done.includes(s.key);
    const body = `<span><b>Вихід ${escapeHtml(s.num)}</b> ${_oneLine(s.text)}${_warnHtml([s.suspect, ...s.tags].filter(Boolean).join(' · '))}</span>`;
    return s.key
      ? `<button type="button" class="dev-check-row" data-act="sign" data-key="${escapeHtml(s.key)}" aria-pressed="${done}">${mark(done)}${body}</button>`
      : `<div class="dev-check-row"><span class="dev-check-mark"></span>${body}</div>`;
  }).join('');

  if (!signs && !v.closed && !v.suspect) return '';
  return `<div class="dev-check-vestibule">
    <div class="dev-check-title">${_oneLine(v.label) || 'Вихід зі станції'}</div>
    ${_warnHtml(v.closed)}${_warnHtml(v.suspect)}
    ${signs ? `<div class="dev-check-kind">Таблички</div>${signs}` : ''}
  </div>`;
}

/**
 * HTML одного рядка нотатки з механікою розкриття кнопки видалення.
 * Структура:
 *   [кнопка-рядок (назва + preview)] [стрілка›] → [Видалити] → [Скасувати]
 * 
 * Стрілка (›) і кнопки видалення/скасування розміщені на 3 годині рядка.
 * При натисканні стрілки: expanded=true → з'являється маленька кнопка «Видалити».
 * При натисканні «Видалити»: pending=true → кнопка стає «Скасувати» (сіра), таймер 4с.
 * При натисканні «Скасувати»: таймер скидається, кнопка повертається до «Видалити».
 */
function _noteRowHtml({ deleteId, slug, posIdx, text, extra, expanded, pending }) {
  const posAttr = posIdx !== undefined ? ' data-pos-idx="' + posIdx + '"' : '';
  let actionHtml;
  if (pending) {
    actionHtml =
      '<button type="button" class="dev-note-undo-btn" ' +
      'data-delete-id="' + deleteId + '" data-slug="' + slug + '"' + posAttr + '>Скасувати</button>';
  } else if (expanded) {
    actionHtml =
      '<button type="button" class="dev-note-delete-btn" ' +
      'data-delete-id="' + deleteId + '" data-slug="' + slug + '"' + posAttr + '>Видалити</button>' +
      '<button type="button" class="dev-note-collapse-btn" ' +
      'data-delete-id="' + deleteId + '" aria-label="Закрити">&times;</button>';
  } else {
    actionHtml =
      '<button type="button" class="dev-note-expand-btn" ' +
      'data-delete-id="' + deleteId + '" aria-label="Дії">›</button>';
  }
  return (
    '<div class="dev-note-row-wrap">' +
      '<button type="button" class="dev-menu-row dev-menu-row--with-action" data-slug="' + slug + '">' +
        '<div class="dev-menu-row-station">' + richText(text) + '</div>' +
        '<div class="dev-menu-row-extra">' + escapeHtml(extra) + '</div>' +
      '</button>' +
      '<div class="dev-note-action-zone">' + actionHtml + '</div>' +
    '</div>'
  );
}

/**
 * Прив'язує логіку стрілки / «Видалити» / «Скасувати» до контейнера.
 * @param {HTMLElement}  container
 * @param {Function}     deleteFn(deleteId, slug, posIdx) — фізичне видалення через tombstone
 * @param {Function}     rerenderFn(container) — перемальовує секцію після видалення
 */
function _bindNoteRowControls(container, deleteFn, rerenderFn) {
  // Стрілка › — розкриває кнопку «Видалити»
  container.querySelectorAll('.dev-note-expand-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const deleteId = btn.dataset.deleteId;
      _expandedRows.add(deleteId);
      rerenderFn(container);
    });
  });

  // Кнопка «Видалити» — переходить у режим «Скасувати», запускає таймер
  container.querySelectorAll('.dev-note-delete-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const deleteId = btn.dataset.deleteId;
      const slug     = btn.dataset.slug;
      const posIdx   = btn.dataset.posIdx;

      const timerId = setTimeout(() => {
        _pendingDeletes.delete(deleteId);
        _expandedRows.delete(deleteId);
        deleteFn(deleteId, slug, posIdx);
        rerenderFn(container);
      }, DELETE_CONFIRM_MS);

      _pendingDeletes.set(deleteId, timerId);
      rerenderFn(container);
    });
  });

  // Кнопка «Скасувати» — скидає таймер, залишає expanded (кнопка «Видалити» видима)
  container.querySelectorAll('.dev-note-undo-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const deleteId = btn.dataset.deleteId;
      clearTimeout(_pendingDeletes.get(deleteId));
      _pendingDeletes.delete(deleteId);
      rerenderFn(container);
    });
  });

  // Кнопка × — закриває зону дій (expanded → false), нічого не видаляє
  container.querySelectorAll('.dev-note-collapse-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      _expandedRows.delete(btn.dataset.deleteId);
      rerenderFn(container);
    });
  });
}

function _bindRowClicks(container, selector) {
  container.querySelectorAll(selector).forEach(row => {
    row.addEventListener('click', () => {
      const slug = row.dataset.slug;
      if (slug) bus.emit('station:open', { slug });
    });
  });
}

function _bindLineFilter(sheet) {
  const filter = sheet.querySelector('#devLineFilter');
  filter.addEventListener('click', e => {
    const btn = e.target.closest('.search-line-btn');
    if (!btn) return;
    _line = btn.dataset.line;
    _checkOrder = null;
    filter.querySelectorAll('.search-line-btn').forEach(b => b.classList.toggle('is-active', b === btn));
    _renderLists(sheet);
  });
}

// ── Розгортні розділи ──
// Стан пам'ятається в Storage — при повторному відкритті шторки секції
// лишаються в тому вигляді, в якому їх залишили минулого разу.
function _getSectionsState() {
  try { return JSON.parse(Storage.get(STORAGE_KEYS.DEV_MENU_SECTIONS) || '{}'); }
  catch(e) { return {}; }
}

function _setCollapsed(section, collapsed) {
  section.classList.toggle('is-collapsed', collapsed);
  section.querySelector('.dev-menu-section-toggle')?.setAttribute('aria-expanded', String(!collapsed));
}

function _setupCollapsibles(sheet) {
  const sectionsState = _getSectionsState();

  sheet.querySelectorAll('.dev-menu-collapsible').forEach(section => {
    const key    = section.dataset.section;
    const toggle = section.querySelector('.dev-menu-section-toggle');
    if (!toggle || toggle.dataset.bound) return;
    toggle.dataset.bound = '1';

    // За замовчуванням (нема збереженого стану) — згорнуто.
    _setCollapsed(section, sectionsState[key] !== true);

    toggle.addEventListener('click', () => {
      const nowCollapsed = !section.classList.contains('is-collapsed');
      _setCollapsed(section, nowCollapsed);

      const current = _getSectionsState();
      current[key] = !nowCollapsed;
      Storage.set(STORAGE_KEYS.DEV_MENU_SECTIONS, JSON.stringify(current));
    });
  });
}


const CHEVRON_SVG = `<svg viewBox="0 0 12 12" width="14" height="14" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const DEV_CHECK_SVG = `<svg viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M14.83 4.89l1.34.94-5.81 8.38H9.02L5.78 9.67l1.34-1.25 2.57 2.4z"/></svg>`;

/** Розділи, на які діє фільтр лінії. */
function _renderLists(sheet) {
  _renderCheck(sheet);
  _renderNotes(sheet);
}

function _renderAll(sheet) {
  _renderLists(sheet);

  const backlogEl = sheet.querySelector('#devMenuBacklog');
  if (backlogEl) {
    // iOS WebKit скидає позицію курсора при будь-якому .value= навіть з тим самим текстом.
    // Пропускаємо перезапис поки textarea у фокусі.
    if (document.activeElement !== backlogEl) {
      backlogEl.value = getDevBacklog();
    }
    if (!backlogEl.dataset.bound) {
      backlogEl.addEventListener('input', () => setDevBacklog(backlogEl.value));
      backlogEl.dataset.bound = '1';
    }
  }
  renderDevAuthSection(sheet.querySelector('#devMenuAuth'), sheet.querySelector('#devMenuCloud'));

  _setupCollapsibles(sheet);
}

/**
 * @param {{section?: string, station?: string}} [opts] — розгорнути й показати
 *   цей розділ; station — розгорнути цю станцію в «Перевірити» і показати її
 */
// «Назад» (ui/sheetNav.js) відкриває це вікно знову
registerSheetRestore('devMenuSheet', () => ({ reopen: () => openDevMenuSheet() }));

export function openDevMenuSheet({ section, station } = {}) {
  if (station) {
    _openStation = station;
    // Станція іншої лінії під фільтром не видна — показуємо всі лінії
    if (_line && state.stationsData?.[station]?.line !== _line) _line = '';
  }

  let sheet = document.getElementById('devMenuSheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id        = 'devMenuSheet';
    sheet.className = 'station-sheet dev-menu-sheet';
    const template = document.getElementById('tpl-dev-menu-sheet');
    sheet.appendChild(template.content.cloneNode(true));
    document.body.appendChild(sheet);

    sheet.querySelector('#devMenuClose')?.addEventListener('click', () => {
      hideSheet(sheet);
    });

    _bindLineFilter(sheet);

    // Емуляція станів: дія виконується після закриття меню, щоб її було видно
    sheet.querySelector('#devEmulation')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-emu]');
      if (!btn) return;
      const custom = sheet.querySelector('#devEmuClockInput')?.value;
      hideSheet(sheet, { onClosed: () => import('../features/devEmulation.js').then(m => m.runEmulation(btn.dataset.emu, { custom })) });
    });

    // Перемальовуємо нотатки/верифікацію, якщо синхронізація щось підтягнула
    bus.on('devmenu:refresh', () => { if (sheet.classList.contains('sheet-open')) _renderAll(sheet); });
    bus.on('station:refresh', () => { if (sheet.classList.contains('sheet-open')) _renderAll(sheet); });
  }

  sheet.querySelectorAll('#devLineFilter .search-line-btn')
    .forEach(b => b.classList.toggle('is-active', b.dataset.line === _line));
  _checkOrder = null;
  _renderAll(sheet);

  showSheet(sheet, 'sheet-fullscreen', 'sheet-scrollable');

  const target = section && sheet.querySelector(`.dev-menu-collapsible[data-section="${section}"]`);
  if (target) {
    // Розгортаємо і сам розділ, і всі батьківські (підрозділи «Емуляції»)
    for (let el = target; el; el = el.parentElement?.closest('.dev-menu-collapsible')) {
      _setCollapsed(el, false);
    }
    const scrollTo = (station && target.querySelector('.dev-check-station.is-open')) || target;
    requestAnimationFrame(() => scrollTo.scrollIntoView({ block: 'start' }));
  }
}
