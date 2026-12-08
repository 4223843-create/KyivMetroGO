// ══ МЕНЮ РОЗРОБНИКА ══
// Окрема повноекранна шторка, доступна плаваючою кнопкою зверху карти
// (лише коли Dev Mode активний). Розділи — за тим, навіщо меню відкрили:
//   Перевірити        — що звірити на станції: сумнівне в даних (domain/devIssues.js),
//                       вагони й двері, таблички виходів
//   Записи            — беклог і нотатки
//   Емуляція          — підставні стани (features/devEmulation.js)
//   Хмара             — синхронізація; стан або форма входу — вгорі шторки
// Фільтр лінії спільний для перших двох. Усередині розділу — чипи, а не
// вкладені розділи. Розділи згорнуті, доки їх не розгорнуть (стан у Storage).

import { state }   from '../core/state.js';
import { bus }     from '../core/eventBus.js';
import { STORAGE_KEYS, Storage } from '../core/storage.js';
import { LINE_COLOR } from '../core/constants.js';
import { ISSUE_TAGS, stationIssues } from '../domain/devIssues.js';
import { declineVykhid } from '../domain/checkin.js';
import { showSheet, hideSheet } from '../ui/sheetNav.js';
import { getPositionDescriptorsForStation } from './renderStation.js';
import {
  renderDevAuthSection, getAllDevNotes, getAllStationNotes,
  getDevBacklog, setDevBacklog, isVerified,
  setDevNote, setStationNote,
  getExitsCatalogStatus, getExitsCatalogCount, cycleExitsCatalogStatus,
  setExitsCatalogVerified, resetExitsCatalogVerified,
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
let _checkView = 'issues';    // 'issues' | 'positions' | 'exits'
let _issueTag  = '';          // '' — усі, інакше id з ISSUE_TAGS
let _noteKind  = '';          // '' | 'station' | 'exit'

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
/** Станції, де є рядки «вагон — двері» без позначки «перевірено». */
function _unverifiedPositions() {
  return _stations().map(([slug, station]) => {
    const color = LINE_COLOR[station.line] || '#888888';
    const count = getPositionDescriptorsForStation(station, color).filter(d => !isVerified(slug, d.key)).length;
    return { slug, station, color, count };
  }).filter(e => e.count > 0);
}

function _renderCheck(sheet, openGroupKey) {
  const groups    = _stations().map(([slug, station]) => ({ slug, station, issues: stationIssues(station) }));
  const positions = _unverifiedPositions();
  const exits     = _stations().filter(([slug]) => getExitsCatalogStatus(slug) !== 'full');
  _renderChips(sheet.querySelector('#devCheckChips'), [
    { id: 'issues',    label: 'Сумнівне',         count: groups.reduce((n, g) => n + g.issues.length, 0) },
    { id: 'positions', label: 'Вагони й двері',   count: positions.length },
    { id: 'exits',     label: 'Таблички виходів', count: exits.length },
  ], _checkView, id => { _checkView = id; _renderCheck(sheet); });

  sheet.querySelector('#devIssueFilter').hidden = _checkView !== 'issues';
  const container = sheet.querySelector('#devMenuCheck');
  if (_checkView === 'issues')     _renderIssues(sheet, container, groups);
  else if (_checkView === 'exits') _renderExitsSection(container, openGroupKey);
  else                             _renderPositions(container, positions);
}

/** Один рядок — одна станція, вигляд як у списку «Запропонувати зміни». */
function _renderPositions(container, entries) {
  if (!entries.length) {
    container.innerHTML = '<div class="dev-menu-empty">Усі виходи позначені як перевірені 🎉</div>';
    return;
  }
  container.innerHTML = entries.map(({ slug, station, color, count }) => `
    <div class="search-item dev-menu-verify-item" data-slug="${slug}">
      <div class="search-item-line" style="background-color:${color}"></div>
      <div class="search-item-text">
        <div>${escapeHtml(station.name)}</div>
        <div class="search-item-hint">${declineVykhid(count)}</div>
      </div>
    </div>`).join('');
  _bindRowClicks(container, '.dev-menu-verify-item');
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


// ── Підрахунок пронумерованих виходів станції ────────────────────────────────
// «Вихід» = exit_numbers із непорожнім полем num ("1", "2" тощо).
// Використовується для лічильника у галочці.

function _countStationExits(station) {
  const catalog = station.exits_catalog;
  if (!catalog) return 0;
  let count = 0;
  for (const ev of Object.values(catalog)) {
    if (ev.hidden) continue;   // прихований вестибюль у картці не показується
    for (const en of (ev.exit_numbers || [])) {
      if ((en.num || '').trim()) count++;
    }
  }
  return count;
}

const DEV_CHECK_SVG = `<svg viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M14.83 4.89l1.34.94-5.81 8.38H9.02L5.78 9.67l1.34-1.25 2.57 2.4z"/></svg>`;


function _renderExitsGroupHtml(title, items, groupKey) {
  const isOpen = _exitsGroupOpen[groupKey] ?? false;
  const bodyHtml = items.length
    ? items.map(e => _exitStationRowHtml(e.slug, e.station, e.color, e.status, e.total, e.count)).join('')
    : `<div class="dev-menu-empty dev-exits-empty">Немає станцій</div>`;

  return `<div class="dev-exits-group${isOpen ? '' : ' is-collapsed'}" data-group="${groupKey}">
    <div class="dev-exits-group-toggle">
      <span class="dev-exits-group-title">${title} <span class="dev-exits-count">${items.length}</span></span>
      <svg class="dev-exits-group-arrow" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M6 9l6 6 6-6"/></svg>
    </div>
    <div class="dev-exits-group-body">
      ${bodyHtml}
    </div>
  </div>`;
}

// Зберігаємо стан розгорнутості груп між перерендерами.
// Ключі: 'unverified' | 'partial' | 'full'
const _exitsGroupOpen = { unverified: false, partial: false, full: false };

const _EXITS_GROUP_KEYS = ['unverified', 'partial', 'full'];

function _renderExitsSection(container, openGroupKey) {
  const unverified = [];
  const partial    = [];
  const full       = [];

  for (const [slug, station] of _stations()) {
    const color  = LINE_COLOR[station.line] || '#888888';
    const total  = _countStationExits(station);
    const status = getExitsCatalogStatus(slug);
    const { count } = getExitsCatalogCount(slug, total);

    const entry = { slug, station, color, status, total, count };
    if (status === 'full')         full.push(entry);
    else if (status === 'partial') partial.push(entry);
    else                           unverified.push(entry);
  }

  // Якщо після дії станція переїхала до іншої групи — відкриваємо ту групу
  if (openGroupKey) _exitsGroupOpen[openGroupKey] = true;

  container.innerHTML =
    _renderExitsGroupHtml('Неперевірені',        unverified, 'unverified') +
    _renderExitsGroupHtml('Частково перевірені', partial,    'partial')    +
    _renderExitsGroupHtml('Повністю перевірені', full,       'full');

  _bindExitsClicks(container);
}

function _exitStationRowHtml(slug, station, color, status, total, count) {
  // ── Ліва галочка (цикл: unverified → partial → … → full → unverified) ──
  const cycleColor   = (status === 'partial' || status === 'full') ? color : 'var(--text-muted)';
  const cycleOpacity = (status === 'partial' || status === 'full') ? '1' : '0.25';

  // ── Права кнопка (одразу → full) ──
  const fullColor   = status === 'full' ? color : 'var(--text-muted)';
  const fullOpacity = status === 'full' ? '1' : '0.25';

  // ── Лічильник під назвою (тільки partial) ──
  const showCounter = status === 'partial' && count > 0 && total > 0;
  const counter = showCounter
    ? `<span class="dev-exits-counter">${count}/${total}</span>`
    : '';

  return `<div class="dev-exits-row dev-exits-row--${status}" data-slug="${slug}" data-total="${total}">
    <button type="button" class="dev-exits-cycle-btn" data-slug="${slug}" data-total="${total}" aria-label="Змінити статус перевірки">
      <span class="dev-exits-check" style="color:${cycleColor}; opacity:${cycleOpacity}">${DEV_CHECK_SVG}</span>
    </button>
    <div class="dev-exits-row-center">
      <span class="dev-exits-row-name">${escapeHtml(station.name)}</span>
      ${counter}
    </div>
    <button type="button" class="dev-exits-full-btn" data-slug="${slug}" data-total="${total}" aria-label="Позначити як повністю перевірені">
      <span class="dev-exits-check" style="color:${fullColor}; opacity:${fullOpacity}">${DEV_CHECK_SVG}</span>
      <span class="dev-exits-check" style="color:${fullColor}; opacity:${fullOpacity}">${DEV_CHECK_SVG}</span>
    </button>
  </div>`;
}

function _bindExitsClicks(container) {
  container.querySelectorAll('.dev-exits-group-toggle').forEach(toggle => {
    toggle.addEventListener('click', e => {
      e.stopPropagation();
      const group = toggle.closest('.dev-exits-group');
      if (!group) return;
      const key = group.dataset.group;
      group.classList.toggle('is-collapsed');
      _exitsGroupOpen[key] = !group.classList.contains('is-collapsed');
    });
  });

  container.querySelectorAll('.dev-exits-row').forEach(row => {
    row.addEventListener('click', e => {
      if (e.target.closest('.dev-exits-cycle-btn, .dev-exits-full-btn')) return;
      const { slug } = row.dataset;
      if (slug) bus.emit('station:open', { slug });
    });
  });

  container.querySelectorAll('.dev-exits-cycle-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const { slug } = btn.dataset;
      const total = Number(btn.dataset.total) || 0;
      const oldStatus = getExitsCatalogStatus(slug);
      const newStatus = cycleExitsCatalogStatus(slug, total);
      const sheet = document.getElementById('devMenuSheet');
      if (!sheet) return;
      // Якщо станція переїхала до іншого розділу — відкриваємо той розділ
      const openKey = newStatus !== oldStatus ? newStatus : null;
      _renderCheck(sheet, openKey);
    });
  });

  container.querySelectorAll('.dev-exits-full-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const { slug } = btn.dataset;
      const oldStatus = getExitsCatalogStatus(slug);
      // Якщо вже full — скидаємо до unverified; інакше — одразу full
      const newStatus = oldStatus === 'full' ? 'unverified' : 'full';
      if (newStatus === 'full') {
        setExitsCatalogVerified(slug);
      } else {
        resetExitsCatalogVerified(slug);
      }
      const sheet = document.getElementById('devMenuSheet');
      if (!sheet) return;
      const openKey = newStatus !== oldStatus ? newStatus : null;
      _renderCheck(sheet, openKey);
    });
  });
}

// ── Перевірити → Сумнівне ──────────────────────────────────────────────────
const _plainBr = text => escapeHtml(text).replace(/&lt;br\s*\/?&gt;/gi, ' / ');

/** Один список на всі види; запис із кількома мітками — один рядок. Тап — відкрити станцію. */
function _renderIssues(sheet, container, groups) {
  const all = groups.flatMap(g => g.issues);
  _renderChips(sheet.querySelector('#devIssueChips'), [
    { id: '', label: 'Усі', count: all.length },
    ...ISSUE_TAGS.map(t => ({ id: t.id, label: t.label, count: all.filter(i => i.tags.includes(t.id)).length })),
  ], _issueTag, id => { _issueTag = id; _renderIssues(sheet, container, groups); });

  const hint = sheet.querySelector('#devIssueHint');
  hint.textContent = ISSUE_TAGS.find(t => t.id === _issueTag)?.hint || '';
  hint.hidden      = !hint.textContent;

  // Мітку обраного чипа не повторюємо в кожному рядку
  const issueHtml = i => {
    const tags = ISSUE_TAGS.filter(t => t.id !== _issueTag && i.tags.includes(t.id))
      .map(t => `<span class="dev-issue-tag">${t.label}</span>`).join('');
    return `<div class="dev-menu-row-detail">${escapeHtml(i.title)}${i.text ? `: ${_plainBr(i.text)}` : ''}` +
      `${i.suspect ? `<div class="dev-issue-suspect">${_plainBr(i.suspect)}</div>` : ''}` +
      `${tags ? `<div class="dev-issue-tags">${tags}</div>` : ''}</div>`;
  };

  const rows = groups
    .map(g => ({ ...g, issues: g.issues.filter(i => !_issueTag || i.tags.includes(_issueTag)) }))
    .filter(g => g.issues.length)
    .map(({ slug, station, issues }) => `
    <button type="button" class="dev-menu-row" data-slug="${escapeHtml(slug)}">
      <div class="dev-menu-row-station" style="color:${LINE_COLOR[station.line] || 'inherit'}">${escapeHtml(station.name)}</div>
      ${issues.map(issueHtml).join('')}
    </button>`).join('');
  container.innerHTML = rows
    ? `<div class="dev-issue-list">${rows}</div>`
    : '<div class="dev-menu-empty">Тут порожньо</div>';
  _bindRowClicks(container, '.dev-menu-row');
}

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

/** @param {{section?: string}} [opts] — розгорнути й показати цей розділ */
export function openDevMenuSheet({ section } = {}) {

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

  _renderAll(sheet);

  showSheet(sheet, 'sheet-fullscreen', 'sheet-scrollable');

  const target = section && sheet.querySelector(`.dev-menu-collapsible[data-section="${section}"]`);
  if (target) {
    // Розгортаємо і сам розділ, і всі батьківські (підрозділи «Емуляції»)
    for (let el = target; el; el = el.parentElement?.closest('.dev-menu-collapsible')) {
      _setCollapsed(el, false);
    }
    requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
  }
}
