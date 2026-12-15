// ══ СЕКУНДОМІР РОЗРОБНИКА (шторка «Маршрут», лише в режимі розробника) ══
// Щоб перевірити калькулятор часу на місці: «Старт» біля дверей вестибюля, далі
// позначки на кожному кроці маршруту (на пероні, у поїзді, вихід з вагона, …),
// остання — «На вулиці». Кожен крок порівнюється з оцінкою.
// Секундомір іде від мітки часу в Storage, тож переживає перезапуск застосунку
// (iPhone вивантажує його у фоні). Поки йде — плашка вгорі екрана з кнопкою
// наступної позначки, щоб не відкривати шторку в метро.

import { state }                from '../../core/state.js';
import { Storage, STORAGE_KEYS, readJsonArray } from '../../core/storage.js';
import { appNow }               from '../../core/clock.js';
import { escapeHtml }           from '../../ui/html.js';
import { showToast }            from '../../ui/toast.js';
import { showCustomConfirm }    from '../../ui/confirm.js';
import { planTrip }             from '../../domain/travelTime.js';
import { isDevMode }            from '../devFlags.js';
import { fmtClock, legsFromTrip, logText, startHint, nextSelection, measureVerdict } from '../../domain/stopwatchLog.js';
import { timeOverride } from './timeConfirm.js';
import { STATION_GEN } from '../../sheets/renderStation.js';
import { addTimeCorrection, incrementConfirmCount } from './data.js';

/** @typedef {import('../../domain/stopwatchLog.js').Run} Run */

const LOG_MAX = 200;

const _name = slug => state.stationsData?.[slug]?.name || slug;

/** @returns {Run|null} */
function _running() {
  try {
    const r = JSON.parse(Storage.get(STORAGE_KEYS.DEV_STOPWATCH) || 'null');
    return r && Number.isFinite(r.start) && Array.isArray(r.legs) && Array.isArray(r.marks) ? r : null;
  } catch {
    return null;
  }
}
const _save = run => run
  ? Storage.set(STORAGE_KEYS.DEV_STOPWATCH, JSON.stringify(run))
  : Storage.remove(STORAGE_KEYS.DEV_STOPWATCH);

/** @returns {Array<Run & {end:number}>} */
const _log = () => readJsonArray(STORAGE_KEYS.DEV_STOPWATCH_LOG);

// ── Дії ──────────────────────────────────────────────────────

/** Кроки маршруту з оцінками, як їх показує шторка (з уточненнями). */
function _legsFor(from, to, exit) {
  const trip = planTrip(state.stationsData, state.lineIntervals, state.serviceBreaks, from, to,
    { exitNum: exit, now: appNow(), override: timeOverride });
  return trip && !('blocked' in trip) ? legsFromTrip(trip, _name, slug => STATION_GEN[slug] || _name(slug)) : null;
}

// Що засікаємо: null — увесь маршрут, { a, b } — кроки з a по b. Скидається,
// коли в шторці вибрали інший маршрут.
/** @type {{a:number,b:number}|null} */
let _sel = null;
let _selFor = '';

function _start(from, to, exit) {
  const legs = _legsFor(from, to, exit);
  if (!legs) { showToast('Для цього маршруту нема розрахунку'); return; }
  const part = _sel && _sel.b < legs.length ? legs.slice(_sel.a, _sel.b + 1) : legs;
  _save({ start: Date.now(), from, to, exit: exit || null, legs: part, marks: [], whole: part.length === legs.length });
  _refreshAll();
}

/** Заміри кроків уточнюють оцінку (як «+1» / «−1»), очікування поїзда — лише в журналі. */
function _applyMeasures(run) {
  run.marks.forEach((t, i) => {
    const leg = run.legs[i];
    const sec = (t - (i ? run.marks[i - 1] : 0)) / 1000;
    const verdict = measureVerdict(leg, sec);
    if (verdict === 'confirm') incrementConfirmCount(leg.confSlug, leg.confKey);
    else if (verdict === 'correct') addTimeCorrection(leg.confSlug, leg.confKey, Math.round(sec / 5) * 5);
  });
}

function _mark() {
  const run = _running();
  if (!run) return;
  run.marks.push(Date.now() - run.start);
  if (run.marks.length >= run.legs.length) {
    _finish(run);
    return;
  }
  _save(run);
  _refreshAll();
}

function _undoMark() {
  const run = _running();
  if (!run?.marks.length) return;
  run.marks.pop();
  _save(run);
  _refreshAll();
}

function _finish(run) {
  _applyMeasures(run);
  const log = _log();
  log.push({ ...run, end: Date.now() });
  Storage.set(STORAGE_KEYS.DEV_STOPWATCH_LOG, JSON.stringify(log.slice(-LOG_MAX)));
  _save(null);
  showToast(`Заміряно: ${fmtClock(run.marks[run.marks.length - 1])}`);
  _refreshAll();
  _onMeasured?.();
}

function _stop() {
  const run = _running();
  if (!run) return;
  showCustomConfirm('Зупинити секундомір?<br>Позначки, які вже є, збережуться',
    () => {
      if (run.marks.length) _finish(run);
      else { _save(null); _refreshAll(); }
    },
    () => { _save(null); _refreshAll(); },
    () => {},
    'Зберегти', 'Не зберігати');
}

async function _copyLog() {
  const text = logText(_log(), _name);
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast('Заміри скопійовано');
  } catch {
    showToast('Не вдалося скопіювати');
  }
}

function _clearLog() {
  showCustomConfirm('Видалити всі заміри?', () => {
    Storage.remove(STORAGE_KEYS.DEV_STOPWATCH_LOG);
    _refreshAll();
  }, null, null, 'Видалити', 'Скасувати', 'confirm-btn-discard', 'confirm-btn-neutral');
}

// ── Розмітка ─────────────────────────────────────────────────

function _splitsHtml(run) {
  return run.marks.map((t, i) => {
    const prev = i ? run.marks[i - 1] : 0;
    const leg = run.legs[i];
    const diff = (t - prev) / 1000 - leg.est;
    const sign = diff >= 0 ? '+' : '−';
    return `<li><span>${escapeHtml(leg.label)}</span>
      <span class="dev-sw-split">${fmtClock(t - prev)} <span class="dev-sw-diff">${sign}${fmtClock(Math.abs(diff) * 1000)}</span></span></li>`;
  }).join('');
}

/** Панель у шторці «Маршрут». */
export function renderStopwatchPanel(el) {
  if (!el) return;
  _panelEl = el;
  const run = _running();
  const log = _log();
  let html = '<div class="dev-sw-title">Секундомір</div>';
  if (run) {
    const next = run.legs[run.marks.length];
    const part = run.whole === false ? `<br>${run.legs.map(l => escapeHtml(l.short || l.label)).join(' · ')}` : '';
    html += `<div class="dev-sw-route">${escapeHtml(_name(run.from))} → ${escapeHtml(_name(run.to))}${run.exit ? `, вихід ${escapeHtml(run.exit)}` : ''}${part}</div>
      <div class="dev-sw-time" data-sw-time>${fmtClock(Date.now() - run.start)}</div>
      <ol class="dev-sw-splits">${_splitsHtml(run)}</ol>
      <div class="dev-sw-btns">
        <button type="button" class="dev-sw-btn dev-sw-mark" data-sw="mark">${escapeHtml(next?.label || '')}</button>
      </div>
      <div class="dev-sw-btns dev-sw-btns-small">
        <button type="button" class="dev-sw-link" data-sw="undo" ${run.marks.length ? '' : 'disabled'}>скасувати позначку</button>
        <button type="button" class="dev-sw-link" data-sw="stop">зупинити</button>
      </div>`;
  } else {
    const r = /** @type {any} */ (_currentRoute?.() || {});
    const legs = r.from && r.to ? _legsFor(r.from, r.to, r.exit) : null;
    const sig = `${r.from}|${r.to}|${r.exit}`;
    if (sig !== _selFor) { _sel = null; _selFor = sig; }
    if (_sel && legs && _sel.b >= legs.length) _sel = null;
    if (legs) {
      const on = i => !_sel || (i >= _sel.a && i <= _sel.b);
      const first = legs[_sel ? _sel.a : 0];
      html += `<div class="dev-sw-pick-label">Що засікаю</div>
        <div class="dev-sw-pick" role="group" aria-label="Що засікаю">
          <button type="button" class="route-exit-chip${_sel ? '' : ' is-active'}" data-sw="all">увесь маршрут</button>
          ${legs.map((l, i) => `<button type="button" class="route-exit-chip${_sel && on(i) ? ' is-active' : ''}" data-sw="pick" data-i="${i}">${escapeHtml(l.short || l.label)}</button>`).join('')}
        </div>
        <p class="dev-sw-hint">${escapeHtml(startHint(first, _name(r.from)))}</p>
        <div class="dev-sw-btns"><button type="button" class="dev-sw-btn" data-sw="start">Старт</button></div>`;
    } else {
      html += '<p class="dev-sw-hint">Оберіть обидві станції</p>';
    }
  }
  if (log.length) {
    html += `<div class="dev-sw-log-head">Заміри: ${log.length}</div>
      <ul class="dev-sw-log">${log.slice(-5).reverse().map(r => {
        const total = r.marks[r.marks.length - 1] || 0;
        const est = r.legs.slice(0, r.marks.length).reduce((a, l) => a + l.est, 0);
        return `<li>${escapeHtml(_name(r.from))} → ${escapeHtml(_name(r.to))}${r.exit ? `, вихід ${escapeHtml(r.exit)}` : ''}
          <span class="dev-sw-split">${fmtClock(total)} <span class="dev-sw-diff">оцінка ${fmtClock(est * 1000)}</span></span></li>`;
      }).join('')}</ul>
      <div class="dev-sw-btns dev-sw-btns-small">
        <button type="button" class="dev-sw-link" data-sw="copy">скопіювати всі</button>
        <button type="button" class="dev-sw-link" data-sw="clear">видалити всі</button>
      </div>`;
  }
  el.innerHTML = html;
  if (!el.dataset.swBound) {
    el.dataset.swBound = '1';
    el.addEventListener('click', _onClick);
  }
  _tick();
}

/** @type {HTMLElement|null} */
let _panelEl = null;
/** @type {(() => {from:string|null,to:string|null,exit:string|null}) | null} */
let _currentRoute = null;
/** @type {(() => void) | null} */
let _onMeasured = null;
/** Хто знає вибраний маршрут у шторці (routeCalc передає себе) і що робити після заміру. */
export function setRouteSource(fn, onMeasured = null) { _currentRoute = fn; _onMeasured = onMeasured; }

function _onClick(e) {
  const btn = /** @type {HTMLElement} */ (e.target).closest('[data-sw]');
  if (!btn) return;
  e.stopPropagation();
  switch (btn.dataset.sw) {
    case 'start': {
      const r = _currentRoute?.();
      if (r?.from && r?.to) _start(r.from, r.to, r.exit);
      break;
    }
    case 'all':   _sel = null; _refreshAll(); break;
    case 'pick':  _sel = nextSelection(_sel, Number(btn.dataset.i)); _refreshAll(); break;
    case 'mark':  _mark(); break;
    case 'undo':  _undoMark(); break;
    case 'stop':  _stop(); break;
    case 'copy':  _copyLog(); break;
    case 'clear': _clearLog(); break;
  }
}

// ── Плашка вгорі екрана, поки секундомір іде ─────────────────

let _bar = null;
let _timer = null;

function _renderBar() {
  const run = isDevMode() ? _running() : null;
  if (!run) {
    _bar?.remove();
    _bar = null;
    return;
  }
  if (!_bar) {
    _bar = document.createElement('div');
    _bar.id = 'devStopwatchBar';
    _bar.className = 'dev-sw-bar';
    _bar.addEventListener('click', e => {
      const btn = /** @type {HTMLElement} */ (e.target).closest('[data-sw]');
      if (btn) { _onClick(e); return; }
      import('../routeCalc.js').then(m => m.openRouteSheet({ to: _running()?.to })).catch(() => {});
    });
    document.body.appendChild(_bar);
  }
  const next = run.legs[run.marks.length];
  _bar.innerHTML = `<span class="dev-sw-bar-time" data-sw-time>${fmtClock(Date.now() - run.start)}</span>
    <button type="button" class="dev-sw-bar-btn" data-sw="mark">${escapeHtml(next?.label || '')}</button>`;
}

function _tick() {
  const run = _running();
  document.querySelectorAll('[data-sw-time]').forEach(el => {
    if (run) el.textContent = fmtClock(Date.now() - run.start);
  });
  if (run && !_timer) _timer = setInterval(_tick, 1000);
  if (!run && _timer) { clearInterval(_timer); _timer = null; }
}

function _refreshAll() {
  _renderBar();
  if (_panelEl?.isConnected) renderStopwatchPanel(_panelEl);
  _tick();
}

/** Після запуску застосунку: секундомір ішов — повертаємо плашку. */
export function initStopwatch() {
  if (!_running()) return;
  _refreshAll();
}
