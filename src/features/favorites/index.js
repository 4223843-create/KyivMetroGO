// ══ FEATURE: ОБРАНЕ — UI-ШАР ══
// Відповідальність: рендеринг та взаємодія UI для Обраного.
// Бізнес-логіка — у domain/favorites.js.
//
// Публічне API (UI):
//   updateFavDock()    → оновлює іконку dock
//   openFavSheet()     → відкриває шторку Обраного
//   closeFavSheet()    → закриває шторку
//   renderFavList(favs)→ перемальовує список
//   getEmptyFavHtml()  → HTML порожнього стану
//
// Ре-експорти з domain (для зворотної сумісності зі споживачами):
//   getFavs, saveFavs, isFav, toggleFav,
//   getExitFavs, exitFavId, isExitFav, toggleExitFav, replaceExitFav
//
// Bus-підписки:
//   'fav:updated'           → updateFavDock()
//   'fav:externally-updated'→ updateFavDock() + re-render якщо шторка відкрита

import Sortable            from 'sortablejs';
import { state }           from '../../core/state.js';
import { STORAGE_KEYS, Storage } from '../../core/storage.js';
import { getPref, setPref } from '../../core/prefs.js';
import { bus }             from '../../core/eventBus.js';
import { Icons }           from '../../ui/icons.js';
import { FAV_DISPLAY_NAMES, DIR_SHORT_NAMES } from '../../core/constants.js';
import { lineTextColor } from '../../ui/components.js';
import { initKinematicSwipe } from '../../ui/swipe.js';
import { showSheet, hideSheet, registerSheetRestore } from '../../ui/sheetNav.js';
import { slugByName }         from '../../data/stations.js';
import { isHintDone, markHintDone, flyAwayHint, initHintGestures } from '../hints.js';
import { dismissHintWithDoors } from '../../ui/animations.js';
import { showToast }          from '../../ui/toast.js';
import { matchStations, stationItemHtml, fromEnLayout } from '../search.js';
import { renderDirections, applyFavPillStyles } from '../../sheets/renderStation.js';

import {
  getFavs,
  saveFavs,
  isFav,
  toggleFav,
  getExitFavs,
  exitFavId,
  isExitFav,
  toggleExitFav,
  replaceExitFav,
  clearExitFavs,
} from '../../domain/favorites.js';
import { escapeHtml, richText } from '../../ui/html.js';
import { stationColor } from '../../domain/vestibules.js';

// ── Ре-експорти для зворотної сумісності ─────────────────────
// sheetsManager.js, stationSheet.js, stationEvents.js, settings.js
// імпортують ці функції з features/favorites — вони делегують у domain.
export {
  getFavs, saveFavs, isFav, toggleFav,
  getExitFavs, exitFavId, isExitFav, toggleExitFav, replaceExitFav, clearExitFavs,
};

// ══ DOM-ВУЗЛИ ════════════════════════════════════════════════

const favSheet     = document.getElementById('favSheet');
const favBody      = document.getElementById('favBody');
const favClose     = document.getElementById('favClose');

// ══ ПОРОЖНІЙ СТАН ════════════════════════════════════════════

function getEmptyFavHtml() {
  const colors = ['var(--line-blue)', 'var(--line-red)', 'var(--line-green)'];
  const color  = colors[state.emptyFavColorIdx % colors.length];
  state.emptyFavColorIdx++;

  return `
    <div class="fav-empty-state">
      <div class="fav-add-search">
        <input type="text" class="search-input fav-add-input" placeholder="Додати станцію"
               aria-label="Назва станції, яку додати до Вибраного" autocomplete="off">
        <div class="search-results fav-add-results" aria-live="polite"></div>
      </div>
      <div class="fav-empty-explain">
      <p class="fav-empty-text-lg">
        Натисніть
        <svg viewBox="0 0 17 17" fill="${color}" class="fav-empty-heart" role="img" aria-label="серце">
          <path d="${Icons.heartOutlinePath}"></path>
        </svg> на картці станції,<br>щоб зберегти її до <span style="font-variant:small-caps;letter-spacing:0.04em">Вибраного</span>
      </p>
    <br>
      <p class="fav-empty-text-lg">
        Натисніть двічі на вагон і двері,<br>
        щоб додати до <span style="font-variant:small-caps;letter-spacing:0.04em">Вибраного</span><br>потрібний вихід
        <br><svg xmlns="http://www.w3.org/2000/svg" viewBox="30 30 340 160" aria-hidden="true" style="width: 72px; display: inline-block; vertical-align: -6px; margin: 0 4px;">
          <rect width="160" height="160" x="30" y="30" fill="var(--bg-card)" rx="36"/>
          <path fill="var(--text-muted)" d="M87 76.14c0-1.74-.94-3.04-2.4-3.52 1.02-.58 1.64-1.64 1.64-3.02 0-2.2-1.5-3.6-3.74-3.6h-3.84v14H83c2.38 0 4-1.52 4-3.86m-6.76-8.82h2.16c1.4 0 2.32.96 2.32 2.4s-.92 2.38-2.32 2.38h-2.16zm0 6.12h2.72c1.5 0 2.52 1.04 2.52 2.6 0 1.58-1.02 2.64-2.52 2.64h-2.72zm18.44 2.52 1.66 4.04h1.76l-6.06-14h-1.46l-6.06 14h1.76l1.7-4.04zm-3.36-8.02 2.8 6.66h-5.6zm16.36-.66V66h-6.98v14h1.52V67.28zM127.56 73c0-4.26-2.82-7.16-6.98-7.16-4.14 0-6.96 2.9-6.96 7.16 0 4.24 2.82 7.16 6.96 7.16 4.16 0 6.98-2.92 6.98-7.16m-12.38 0c0-3.44 2.2-5.78 5.4-5.78 3.22 0 5.42 2.34 5.42 5.78 0 3.42-2.2 5.78-5.42 5.78-3.2 0-5.4-2.36-5.4-5.78m24.64.58V80h1.52V66h-1.52v6.3h-7.74V66h-1.52v14h1.52v-6.42z"/>
          <path fill="#ABABAB" d="M126.45 145.16c0-5.32-2.24-9.1-6.02-11.55 2.87-2.1 4.62-5.25 4.62-9.52 0-8.12-6.09-13.79-15.05-13.79s-15.05 5.67-15.05 13.79h9.45c0-3.36 2.31-5.74 5.6-5.74s5.6 2.38 5.6 5.74-2.31 5.88-5.6 5.88h-3.22v7.56H110c4.13 0 7 3.22 7 7.63s-2.87 7.49-7 7.49-7-3.08-7-7.49h-9.45c0 9.17 6.65 15.54 16.45 15.54s16.45-6.37 16.45-15.54"/>
          <rect width="160" height="160" x="210" y="30" fill="var(--bg-card)" rx="36"/>
          <path fill="var(--text-muted)" d="M275.58 80v3.2H277v-4.48h-1.5V66h-8.72v7.46c0 4.38-1.24 5.26-1.24 5.26h-1.24v4.48h1.42V80zm-7.24-6.52v-6.2h5.6v11.44h-6.7s1.1-1.02 1.1-5.24m19.84 2.66c0-1.74-.94-3.04-2.4-3.52 1.02-.58 1.64-1.64 1.64-3.02 0-2.2-1.5-3.6-3.74-3.6h-3.84v14h4.34c2.38 0 4-1.52 4-3.86m-6.76-8.82h2.16c1.4 0 2.32.96 2.32 2.4s-.92 2.38-2.32 2.38h-2.16zm0 6.12h2.72c1.5 0 2.52 1.04 2.52 2.6 0 1.58-1.02 2.64-2.52 2.64h-2.72zm11.4 5.28v-5.14h5.22V72.3h-5.22v-5.02h5.88V66h-7.4v14h7.5v-1.28zm13.1-4.9c2.42 0 4.06-1.52 4.06-3.9S308.34 66 305.92 66h-3.8v14h1.58v-6.18zm-2.22-6.5h2.22c1.5 0 2.5 1.04 2.5 2.6 0 1.54-1 2.58-2.5 2.58h-2.22zm9.28-1.32v14h1.52V66z"/>
          <path fill="#ABABAB" d="M286.54 152.3c17.08-17.08 19.39-22.61 19.39-28 0-9.17-6.79-14-15.68-14-10.29 0-16.52 6.51-16.52 16.1h9.45c0-4.62 2.38-7.98 7.14-7.98 3.22 0 6.16 1.54 6.16 6.44 0 2.87-.98 6.23-22.54 27.79V160h31.99v-7.7z"/>
        </svg>
        </p>
      </div>
    </div>`;
}

// ══ ДОДАВАННЯ СТАНЦІЇ З ПОРОЖНЬОГО ВИБРАНОГО ═════════════════
// Поле «Додати станцію» підказує станції так само, як пошук. Обрана станція
// показує свої напрямки з вагонами й дверима, як у картці: тап по пілюлях
// додає вихід (одна позиція на напрямок, як і в картці), а кнопка —
// всю станцію без виходу.

let _addQuery = '';

function _renderAddResults(input) {
  const results = favBody.querySelector('.fav-add-results');
  if (!results) return;
  const q = input.value.trim().toLowerCase();
  _addQuery = input.value;
  favBody.querySelector('.fav-empty-state')?.classList.toggle('fav-adding', !!q || document.activeElement === input);
  if (!q || !state.stationsData) { results.innerHTML = ''; return; }
  let matched = matchStations(q);
  if (!matched.length) matched = matchStations(fromEnLayout(q));
  results.innerHTML = matched.length
    ? matched.map(({ s, isExitOnly, exitHint }) => stationItemHtml(s, isExitOnly, exitHint)).join('')
    : '<p class="fav-empty-text">Нічого не знайдено</p>';
}

function _showAddStation(slug) {
  const s = state.stationsData?.[slug];
  if (!s) return;
  const color = stationColor(s);
  favBody.innerHTML = `
    <div class="fav-add-station" data-slug="${slug}">
      <div class="search-item fav-add-head">
        <div class="search-item-line" style="background-color:${lineTextColor(color)}"></div>
        <div class="search-item-text"><span>${escapeHtml(s.name)}</span></div>
      </div>
      <p class="fav-add-hint">Натисніть на вагон і двері біля потрібного виходу або&nbsp;додайте всю станцію</p>
      <div class="exit-replace-btns fav-add-btns">
        <button type="button" class="exit-replace-btn confirm-btn-discard" data-act="back">Назад</button>
        <button type="button" class="exit-replace-btn confirm-btn-save" data-act="station">Додати всю станцію</button>
      </div>
      <div class="fav-add-dirs">${renderDirections(s, color)}</div>
    </div>`;
  favBody.scrollTop = 0;
}

function _backToAddSearch() {
  favBody.innerHTML = getEmptyFavHtml();
  const input = favBody.querySelector('.fav-add-input');
  input.value = _addQuery;
  _renderAddResults(input);
}

function _pickAddExit(target, slug) {
  const pos = target.dataset.pos;
  if (!pos) return;
  const color = stationColor(state.stationsData?.[slug]);
  const paint = (el, on) => el && applyFavPillStyles(el, color, on);
  let result = toggleExitFav(slug, pos);
  if (result.status === 'replace') {
    // Тут людина саме обирає вихід — інший з того самого напрямку просто замінюємо
    paint(favBody.querySelector(`.fav-tap-target[data-pos="${CSS.escape(result.existing.pos)}"]`), false);
    replaceExitFav(slug, result.existing, pos);
    result = { status: 'added' };
  }
  if (result.status === 'unknown') return;
  paint(target, result.status === 'added');
  const done = favBody.querySelector('[data-act="station"]');
  if (done) done.textContent = getExitFavs().some(f => f.slug === slug) ? 'Готово' : 'Додати всю станцію';
}

function _onAddClick(e) {
  const picker = favBody.querySelector('.fav-add-station');
  if (picker) {
    const slug   = picker.dataset.slug;
    const act    = e.target.closest('[data-act]')?.dataset.act;
    const target = e.target.closest('.fav-tap-target');
    if (act === 'back') _backToAddSearch();
    else if (act === 'station') {
      if (!isFav(slug)) toggleFav(slug);
      _addQuery = '';
      renderFavList(getFavs());
    } else if (target) _pickAddExit(target, slug);
    return true;
  }
  const item = e.target.closest('.fav-add-results .search-item');
  if (item?.dataset.slug) {
    favBody.querySelector('.fav-add-input')?.blur();
    _showAddStation(item.dataset.slug);
    return true;
  }
  return false;
}

// Клавіатура: шторка піднімається над нею, як у пошуку
let _vpCleanup = null;
function _fitAboveKeyboard() {
  const vp = window.visualViewport;
  if (!vp || _vpCleanup) return;
  const onResize = () => {
    const keyboardH = window.innerHeight - (vp.offsetTop ?? 0) - vp.height;
    favSheet.style.maxHeight = `${vp.height * 0.92}px`;
    favSheet.style.bottom    = `${Math.max(0, keyboardH)}px`;
  };
  onResize();
  vp.addEventListener('resize', onResize);
  vp.addEventListener('scroll', onResize);
  _vpCleanup = () => {
    vp.removeEventListener('resize', onResize);
    vp.removeEventListener('scroll', onResize);
    favSheet.style.maxHeight = '';
    favSheet.style.bottom    = '';
  };
}
function _releaseKeyboardFit() {
  _vpCleanup?.();
  _vpCleanup = null;
}

// ══ РЕНДЕР СПИСКУ ОБРАНОГО ════════════════════════════════════

/**
 * Рядки «Вибраного» в тому порядку й вигляді, як у шторці: станція, напрямок
 * («попередня …»), збережені виходи. Ними ж живиться віджет Android.
 * @param {string[]} favs
 * @returns {Array<{slug:string, rowId:string, name:string, displayName:string,
 *   dir:string, formattedDir:string, color:string, exits:object[]}>}
 */
export function buildFavRows(favs = getFavs()) {
  const exitFavsList = getExitFavs();
  const items        = [];

  favs.forEach(slug => {
    const s = state.stationsData?.[slug];
    if (!s) return;
    const stationExits = exitFavsList.filter(f => f.slug === slug);
    if (!stationExits.length) {
      items.push({ slug, name: s.name, dir: '', color: stationColor(s), exits: [] });
    } else {
      const grouped = {};
      stationExits.forEach(e => {
        if (!grouped[e.dir]) grouped[e.dir] = [];
        grouped[e.dir].push(e);
      });
      Object.entries(grouped).forEach(([dir, eList]) => {
        items.push({ slug, name: s.name, dir, color: stationColor(s), exits: eList });
      });
    }
  });

  items.forEach(item => { item.rowId = `${item.slug}::${item.dir}`; });

  let savedOrder;
  try { savedOrder = JSON.parse(Storage.get(STORAGE_KEYS.FAV_ROWS_ORDER) || '[]'); }
  catch { savedOrder = []; }

  const orderMap      = new Map(savedOrder.map((id, i) => [id, i]));
  const getEffectiveIdx = item => {
    const direct = orderMap.get(item.rowId);
    if (direct !== undefined) return direct;
    for (const [id, i] of orderMap) {
      if (id.startsWith(item.slug + '::')) return i + 0.5;
    }
    return 99999;
  };

  items.sort((a, b) => {
    const va = getEffectiveIdx(a), vb = getEffectiveIdx(b);
    if (va === vb) return a.dir.localeCompare(b.dir);
    return va - vb;
  });

  items.forEach(item => {
    item.displayName  = FAV_DISPLAY_NAMES[item.slug] || item.name;
    item.formattedDir = _formatFavDir(item);
  });
  return items;
}

function _formatFavDir(item) {
  if (!item.dir || item.dir === 'undefined') return '';
  const cleanDir = item.dir.trim();
  const lower    = cleanDir.toLowerCase();
  if (lower === 'кінцева' || lower === 'вихід праворуч') return lower;
  if (lower.includes('довгий перехід')) return 'довгий перехід на Майдан Незалежності';
  const isPrev       = lower.startsWith('попередня');
  let stationName    = cleanDir.replace(/^попередня\s+/i, '').trim();
  const targetSlug   = slugByName(stationName);
  if (targetSlug && FAV_DISPLAY_NAMES[targetSlug]) {
    stationName = FAV_DISPLAY_NAMES[targetSlug];
  } else if (item.exits.length > 1) {
    stationName = DIR_SHORT_NAMES[stationName.toLowerCase()] || stationName;
  }
  return isPrev ? `попередня ${stationName}` : stationName;
}

function renderFavList(favs) {
  if (!favs.length) { favBody.innerHTML = getEmptyFavHtml(); return; }

  const items = buildFavRows(favs);

  const listHtml = items.map(item => {
    const { displayName, formattedDir } = item;

    let squaresHtml = '';
    if (item.exits.length > 0) {
      const isCompact      = item.exits.length > 2;
      const containerClass = isCompact ? 'fav-exits-container fav-exits-compact' : 'fav-exits-container';
      const groupsHtml     = item.exits.map(f =>
        `<div class="fav-exit-group"><div class="fav-pos-square" style="color:${lineTextColor(item.color)}">${escapeHtml(f.wagon)}</div><div class="fav-pos-square" style="color:${lineTextColor(item.color)}">${escapeHtml(f.doors)}</div></div>`
      ).join('<div class="fav-exit-sep"></div>');
      squaresHtml = `<div class="${containerClass}">${groupsHtml}</div>`;
    }

    // Напрямок (dir) приходить зі сховища чи резервної копії — екрануємо (огляд коду №13)
    return `<div class="fav-item" data-slug="${escapeHtml(item.slug)}" data-row-id="${escapeHtml(item.rowId)}">
      <button class="fav-open-btn" data-slug="${escapeHtml(item.slug)}" style="border-left-color:${lineTextColor(item.color)}">
        <div class="fav-text-wrap">
          <span class="fav-station-name ${item.exits.length > 1 ? 'fav-small' : ''}">${escapeHtml(displayName)}</span>
          ${(formattedDir && item.exits.length > 0) ? `<span class="fav-dir-name ${item.exits.length > 1 ? 'fav-small-dir' : ''}">${richText(formattedDir)}</span>` : ''}
        </div>
        ${squaresHtml}
      </button>
      <div class="fav-drag-handle" aria-hidden="true">⠿</div>
    </div>`;
  }).join('');

  favBody.innerHTML = listHtml;

  function saveOrder() {
    const rowIds   = [...favBody.querySelectorAll('.fav-item')].map(i => i.dataset.rowId).filter(Boolean);
    Storage.set(STORAGE_KEYS.FAV_ROWS_ORDER, JSON.stringify(rowIds));
    const domSlugs = [...new Set([...favBody.querySelectorAll('.fav-item')].map(i => i.dataset.slug).filter(Boolean))];
    saveFavs([...domSlugs, ...favs.filter(s => !domSlugs.includes(s))]);
    bus.emit('fav:reordered');
  }

  if (Sortable) {
    if (favBody._sortable) favBody._sortable.destroy();
    favBody._sortable = new Sortable(favBody, {
      draggable:      '.fav-item',
      handle:         '.fav-drag-handle',
      animation:      0,
      ghostClass:     'fav-ghost',
      dragClass:      'fav-dragging',
      fallbackOnBody: true,
      swapThreshold:  0.65,
      swap:           true,
      swapClass:      'fav-swap-highlight',
      forceFallback:  true,
      onEnd:          saveOrder,
    });
  }
}

// ══ ВІДКРИТТЯ / ЗАКРИТТЯ ══════════════════════════════════════

// «Назад» (ui/sheetNav.js) відкриває це вікно знову
registerSheetRestore('favSheet', () => ({ reopen: () => openFavSheet() }));

export function openFavSheet() {
  const favs = getFavs();
  _addQuery = '';
  if (!state.stationsData) favBody.innerHTML = `<p class="fav-empty-text">Дані ще завантажуються…</p>`;
  else if (!favs.length)   favBody.innerHTML = getEmptyFavHtml();
  else                     renderFavList(favs);
  showSheet(favSheet);

  const hideInfo   = getPref('hideInfoBlocks');
  const startOnFav = getPref('startOnFav');
  const hasAnyFavs = getFavs().length > 0 || getExitFavs().length > 0;

  if (!hideInfo && !startOnFav && hasAnyFavs) {
    const streak = parseInt(Storage.get(STORAGE_KEYS.FAV_ONLY_STREAK) || '0', 10) + 1;
    Storage.set(STORAGE_KEYS.FAV_ONLY_STREAK, String(streak));
    if (streak >= 5 && !isHintDone(FAV_ONLY_HINT) && !document.getElementById('favOnlyHint')) {
      _insertFavOnlyHint();
    }
  }
}

function closeFavSheet() {
  hideSheet(favSheet);
}

// ══ DOCK-ІКОНКА ══════════════════════════════════════════════

export function updateFavDock() {
  const btn = document.getElementById('favListBtn');
  if (!btn) return;
  btn.innerHTML = getFavs().length > 0
    ? Icons.dockHeartFilled
    : Icons.dockHeartEmpty;
}

// ══ ПІДКАЗКА «ВИБРАНЕ ПРИ ЗАПУСКУ» ═══════════════════════════

// Як підказки в картці станції: змах убік або «Скасувати» — більше не показуємо,
// «Обрати» — вмикає «Під час запуску: вибране».
const FAV_ONLY_HINT = 'favOnly';
const SC = text => `<span style="font-variant: small-caps; letter-spacing: 0.04em;">${text}</span>`;

function _insertFavOnlyHint() {
  if (document.getElementById('favOnlyHint')) return;
  const hint     = document.createElement('div');
  hint.id        = 'favOnlyHint';
  hint.className = 'onboarding-hint onboarding-hint-actions';
  hint.dataset.hint = FAV_ONLY_HINT;
  hint.setAttribute('role', 'note');
  hint.innerHTML =
    `<span class="hint-icon-wrap">${Icons.info}</span>` +
    `<span class="hint-text">Внесли до ${SC('Вибраного')} все, чого&nbsp;потребуєте для&nbsp;швидкої навігації в&nbsp;метро? ` +
    `Оберіть «Під&nbsp;час запуску:&nbsp;${SC('вибране')}»</span>` +
    `<div class="exit-replace-btns">` +
      `<button type="button" class="exit-replace-btn confirm-btn-save" data-act="pick">Обрати</button>` +
      `<button type="button" class="exit-replace-btn confirm-btn-discard" data-act="cancel">Скасувати</button>` +
    `</div>`;
  hint.addEventListener('click', e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    markHintDone(FAV_ONLY_HINT);
    if (act === 'pick') {
      setPref('startOnFav', true);
      dismissHintWithDoors(hint);
      showToast('Під час запуску: Вибране');
    } else {
      flyAwayHint(hint);
    }
  });
  favBody.insertBefore(hint, favBody.firstChild);
}

function _dismissFavOnlyHint() {
  Storage.set(STORAGE_KEYS.FAV_ONLY_STREAK, '0');
  document.getElementById('favOnlyHint')?.remove();
}

// ══ ІНІЦІАЛІЗАЦІЯ ═════════════════════════════════════════════

let _started = false;

/** Вмикає шторку «Вибране» та її bus-підписки. Повторний виклик нічого не робить. */
export function initFavorites() {
  if (_started) return;
  _started = true;

  favBody.addEventListener('input', e => {
    if (e.target.classList.contains('fav-add-input')) _renderAddResults(e.target);
  });
  favBody.addEventListener('focusin', e => {
    if (e.target.classList.contains('fav-add-input')) {
      favBody.querySelector('.fav-empty-state')?.classList.add('fav-adding');
      _fitAboveKeyboard();
    }
  });
  favBody.addEventListener('focusout', e => {
    if (!e.target.classList.contains('fav-add-input')) return;
    _releaseKeyboardFit();
    if (!e.target.value.trim()) favBody.querySelector('.fav-empty-state')?.classList.remove('fav-adding');
  });

  favBody.addEventListener('click', e => {
    if (_onAddClick(e)) return;
    const btn = e.target.closest('.fav-open-btn');
    if (btn?.dataset.slug) bus.emit('station:open', { slug: btn.dataset.slug });
  });

  // ── Bus-підписки ──

  // Після toggleFav / replaceExitFav (domain) → оновлюємо dock.
  bus.on('fav:updated', updateFavDock);

  // Крос-табна синхронізація: domain оновив кеш і емітував подію.
  bus.on('fav:externally-updated', () => {
    updateFavDock();
    if (favSheet?.classList.contains('sheet-open')) {
      renderFavList(getFavs());
    }
  });

  bus.on('fav:render-on-load', () => {
    const favs = getFavs();
    if (!favs.length) favBody.innerHTML = getEmptyFavHtml();
    else renderFavList(favs);
  });

  bus.on('fav:dismiss-hint', _dismissFavOnlyHint);

  favClose.addEventListener('click', closeFavSheet);
  setTimeout(() => initKinematicSwipe(favSheet, favBody, closeFavSheet), 0);
  initHintGestures(favBody);
}
