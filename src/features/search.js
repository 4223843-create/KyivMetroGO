// ══ FEATURE: ПОШУК СТАНЦІЙ — UI-ШАР ══
// Відповідальність: рендеринг результатів пошуку та управління шторкою.
// Нечіткий пошук з підтримкою транслітерації, акронімів та аліасів.
//
// Публічне API:
//   renderSearchResults(query, container, lineFilter) → void
//   invalidateSearchCache()                          → void
//   openSearchSheet()                                → void

import { state } from '../core/state.js';
import { showSheet, hideSheet, registerSheetRestore } from '../ui/sheetNav.js';
import { initKinematicSwipe } from '../ui/swipe.js';
import { bus }                from '../core/eventBus.js';
import { lineTextColor } from '../ui/components.js';
import { escapeHtml, richText } from '../ui/html.js';
import { fuzzyMatchToken } from '../utils/stringMatchers.js';
import { addressResultsHtml, addressesPending } from './addressSearch.js';
import { stopResultsHtml, stopsPending } from './stopSearch.js';
import { getPref } from '../core/prefs.js';
import { queryWordsForExits, matchExitSearch, exitHintText } from '../data/exitSearch.js';
import { stationColor } from '../domain/vestibules.js';
import { isLocateEnabled, locateToSearch, prefetchAddressGeo } from './currentLocation.js';
import { sheetTabsHtml, bindSheetTabs } from '../ui/sheetTabs.js';
import { recentStations, recentRoute } from './recent.js';

const SEARCH_ALIASES = {
  'площа льва толстого': 'B.Ploshcha_Ukrainskikh_heroiv',
  'плуг': 'B.Ploshcha_Ukrainskikh_heroiv',
  'пуг': 'B.Ploshcha_Ukrainskikh_heroiv',
  'петрівка':            'B.Pochaina',
  'дружби народів':      'G.Zvirynetska',
  'кпі':                 'R.Politekhnychnyi_instytut',
  // Народні назви (Linka 2026-12-18; радянські назви — ні). Без апострофа: його прибирає запит
  'академка':            'R.Akademmistechko',
  'олімпійка':           'B.Olimpiiska',
  'лівобережка':         'R.Livoberezhna',
  'шулявка':             'R.Shuliavska',
  'лукянівка':           'G.Lukianivska',
  'деміївка':            'B.Demiivska',
  'звіринець':           'G.Zvirynetska',
  'політех':             'R.Politekhnychnyi_instytut',
  'виставка':            'B.Vystavkovyi_tsentr',
  'вднг':                'B.Vystavkovyi_tsentr',
  'експоцентр':          'B.Vystavkovyi_tsentr',
  'бесарабка':           'B.Ploshcha_Ukrainskikh_heroiv',
  'бессарабка':          'B.Ploshcha_Ukrainskikh_heroiv',
};

// Латинська розкладка → українська: «[htofnbr» → «хрещатик», якщо людина
// забула перемкнути мову клавіатури.
const EN_TO_UK_LAYOUT = {
  q: 'й', w: 'ц', e: 'у', r: 'к', t: 'е', y: 'н', u: 'г', i: 'ш', o: 'щ', p: 'з',
  '[': 'х', ']': 'ї', a: 'ф', s: 'і', d: 'в', f: 'а', g: 'п', h: 'р', j: 'о',
  k: 'л', l: 'д', ';': 'ж', "'": 'є', z: 'я', x: 'ч', c: 'с', v: 'м', b: 'и',
  n: 'т', m: 'ь', ',': 'б', '.': 'ю', '`': "'",
};

export function fromEnLayout(query) {
  // Уже кирилицею — кома й крапка є розділовими знаками, а не «б» і «ю» («Володимирська, 57»)
  if (/[а-яіїєґ]/i.test(query)) return query;
  return [...query].map(ch => EN_TO_UK_LAYOUT[ch] ?? ch).join('');
}

// Підняти в module scope — не алокуємо масив в циклі по станціях
const SEARCH_ALIASES_ENTRIES = Object.entries(SEARCH_ALIASES);

const LOADING_HTML   = '<p class="fav-empty-text">Дані ще завантажуються…</p>';
const NOT_FOUND_HTML = '<p class="fav-empty-text">Нічого не знайдено</p>';

// Кеш HTML для порожнього запиту без лінійних фільтрів
// Інвалідується при зміні stationsData (нове посилання після reloadStationsData)
let _emptyQueryHtml    = null;
let _emptyQueryDataRef = null;

/** Скидає кеш HTML порожнього запиту (викликається після reloadStationsData). */
function invalidateSearchCache() {
  _emptyQueryHtml    = null;
  _emptyQueryDataRef = null;
}

// stationsData оновлюється на місці (посилання те саме) — скидаємо кеш явно
bus.on('station:refresh', invalidateSearchCache);

/**
 * Відмальовує результати пошуку у container.innerHTML.
 * При порожньому query без фільтра повертає кешований HTML.
 *
 * @param {string}  query       — нормалізований рядок запиту
 * @param {Element} container   — DOM-вузол для вставки результатів
 * @param {Set<string>} lineFilter — активні лінії (порожній Set = всі)
 * @param {string}  typed       — що стоїть у полі, коли query — той самий запит в іншій розкладці
 */
function renderSearchResults(query, container, lineFilter = new Set(), typed = query) {
  if (!state.stationsData) {
    container.innerHTML = LOADING_HTML;
    return;
  }

  let stations = Object.values(state.stationsData);

  if (lineFilter.size > 0) {
    stations = stations.filter(s => lineFilter.has(s.line));
  }

  // ── Порожній запит без фільтра: повертаємо кешований HTML ─
  if (!query && lineFilter.size === 0) {
    if (_emptyQueryDataRef !== state.stationsData || !_emptyQueryHtml) {
      // Сортуємо і рендеримо лише один раз між перезавантаженнями
      const sorted = [...stations].sort((a, b) => a.name.localeCompare(b.name, 'uk'));
      _emptyQueryHtml    = sorted.map(s => stationItemHtml(s, false, null)).join('');
      _emptyQueryDataRef = state.stationsData;
    }
    container.innerHTML = _recentHtml() + _emptyQueryHtml;
    return;
  }

  // ── Порожній запит з фільтром лінії ───────────────────────
  if (!query) {
    stations.sort((a, b) => a.name.localeCompare(b.name, 'uk'));
    container.innerHTML = stations.map(s => stationItemHtml(s, false, null)).join('');
    return;
  }

  const matched = matchStations(query, stations);

  // Дані адрес / зупинок довантажились — перемальовуємо, якщо запит ще той самий
  const rerender = ok => {
    const input = /** @type {HTMLInputElement|null} */ (document.getElementById('searchInput'));
    if (!input || input.value.trim().toLowerCase() !== typed || !container.isConnected) return;
    if (ok) renderSearchResults(typed, container, lineFilter);
    // Не завантажилось (немає мережі): перемальовка знову просила б файл — лише міняємо напис
    else if (container.innerHTML === LOADING_HTML && !addressesPending() && !stopsPending()) {
      container.innerHTML = NOT_FOUND_HTML;
    }
  };
  const addrHtml = addressResultsHtml(query, lineFilter, rerender)
    + stopResultsHtml(query, lineFilter, rerender);

  if (matched.length === 0 && !addrHtml) {
    // Точних збігів немає — назви з помилкою («хрещятик», «почтова», «kreshchatyk»)
    const fuzzy = fuzzyMatchStations(query, stations);
    if (fuzzy.length) {
      container.innerHTML = fuzzy.map(s => stationItemHtml(s)).join('');
      return;
    }
    const converted = typed === query ? fromEnLayout(query) : query;
    if (converted !== query) {
      renderSearchResults(converted, container, lineFilter, typed);
      return;
    }
    container.innerHTML = addressesPending() || stopsPending() ? LOADING_HTML : NOT_FOUND_HTML;
    return;
  }

  // Згадки в рядках транспорту («🚌 51 … вокзал») — нижче за адреси й зупинки
  const row = ({ s, isExitOnly, exitHint }) => stationItemHtml(s, isExitOnly, exitHint);
  const main = matched.filter(m => !m.isTransport);
  const transport = matched.filter(m => m.isTransport);
  const transportTitle = transport.length && addrHtml
    ? `<div class="search-section-title">${TRANSPORT_TITLE}</div>` : '';
  container.innerHTML = main.map(row).join('') + addrHtml + transportTitle + transport.map(row).join('');
}

const TRANSPORT_TITLE = 'Транспорт від виходів';

/**
 * Станції, назва яких схожа на запит з помилкою в 1–2 літери (від 4 літер у слові).
 * Лише коли точних збігів немає (Linka 2026-12-18).
 */
export function fuzzyMatchStations(query, stations = Object.values(state.stationsData ?? {})) {
  const words = query.toLowerCase().trim().replace(/['`ʼ’]/g, '').split(/\s+/).filter(Boolean);
  if (!words.length || words.every(w => w.length < 4)) return [];
  return stations
    .filter(s => words.every(w => s._searchIndex.some(idx => fuzzyMatchToken(w, idx))))
    .sort((a, b) => a.name.localeCompare(b.name, 'uk'));
}

/** «Недавні» згори порожнього пошуку: 3 станції й останній маршрут, далі «Усі станції». */
function _recentHtml() {
  const data = state.stationsData || {};
  const stations = recentStations().map(slug => data[slug]).filter(Boolean);
  const r = recentRoute();
  const routeOk = r && data[r.from] && data[r.to];
  if (!stations.length && !routeOk) return '';
  const routeRow = routeOk
    ? `<div class="search-item search-recent-route" data-from="${r.from}" data-to="${r.to}" role="button" tabindex="0">
        <div class="search-item-line route-stop-line"></div>
        <div class="search-item-text"><span>${escapeHtml(data[r.from].name)} → ${escapeHtml(data[r.to].name)}</span><span class="search-item-hint">маршрут</span></div>
      </div>`
    : '';
  return `<div class="search-section-title">Недавні</div>
    ${stations.map(s => stationItemHtml(s)).join('')}${routeRow}
    <div class="search-section-title">Усі станції</div>`;
}

/**
 * Станції, що відповідають запиту: за назвою, псевдонімом, а нижче — за
 * підписами й вулицями виходів. Те саме, що показує пошук (і підказки
 * в порожньому Вибраному).
 *
 * @param {string}   query    — нормалізований рядок запиту (непорожній)
 * @param {object[]} stations — серед яких шукати (типово всі)
 * @returns {Array<{s: object, isExitOnly: boolean, exitHint: string|null, isTransport?: boolean}>}
 */
export function matchStations(query, stations = Object.values(state.stationsData ?? {})) {
  const rawQuery      = query.toLowerCase().trim().replace(/['`ʼ’]/g, '');
  const queryWords    = rawQuery.split(/\s+/).filter(w => w.length > 0);

  // Від 2 символів: одна літера збігається з десятками вулиць
  const exitWords     = rawQuery.length >= 2 ? queryWordsForExits(rawQuery) : [];
  const matched = [];

  for (const s of stations) {
    const isAlias = SEARCH_ALIASES_ENTRIES.some(([alias, slug]) =>
      slug === s.slug && (alias.startsWith(rawQuery)
        // кожне слово запиту — початок якогось слова псевдоніма («ар» не знаходить «народів»)
        || queryWords.every(qWord => alias.split(/\s+/).some(aw => aw.startsWith(qWord))))
    );

    // ПРОСТА ЛОГІКА: кожне слово з пошуку має збігатися з початком хоча б одного слова в індексі станції
    const isNameMatch = isAlias || queryWords.every(qWord =>
      s._searchIndex.some(idx => idx.startsWith(qWord))
    );

    if (isNameMatch) {
      matched.push({ s, isExitOnly: false, exitHint: null });
      continue;
    }

    // Пошук по виходах: підписи («ТЦ Dream berry») і вулиці («просп. Бажана, 36»)
    const exitHit = matchExitSearch(s._exitSearch, exitWords, { stops: getPref('stopsInSearch') });
    if (exitHit) {
      matched.push({ s, isExitOnly: true, exitHint: exitHintText(exitHit), isTransport: !!exitHit.transport });
    }
  }

  matched.sort((a, b) => {
    // 1. Виходи завжди нижче за станції
    if (a.isExitOnly !== b.isExitOnly) return a.isExitOnly ? 1 : -1;

    // 2. ПРІОРИТЕТ ПЕРШОГО СЛОВА
    // _searchIndex[0] - це завжди перше слово оригінальної назви
    const qFirst = queryWords[0] || '';
    const aFirstWordMatch = a.s._searchIndex[0].startsWith(qFirst);
    const bFirstWordMatch = b.s._searchIndex[0].startsWith(qFirst);

    if (aFirstWordMatch && !bFirstWordMatch) return -1; // 'a' вище
    if (!aFirstWordMatch && bFirstWordMatch) return 1;  // 'b' вище

    // 3. Алфавітне сортування для всіх інших (однакових за пріоритетом)
    return a.s.name.localeCompare(b.s.name, 'uk');
  });

  return matched;
}

/** HTML рядка результату — станція з кольором лінії, як у пошуку. */
export function stationItemHtml(s, isExitOnly = false, exitHint = null) {
  const color = lineTextColor(stationColor(s));
  const hintHtml = isExitOnly && exitHint
    ? `<span class="search-item-hint">${richText(exitHint)}</span>`
    : '';
  return `<div class="search-item" data-slug="${s.slug}" role="button" tabindex="0">
    <div class="search-item-line" style="background-color:${color}"></div>
    <div class="search-item-text"><span>${escapeHtml(s.name)}</span>${hintHtml}</div>
  </div>`;
}

/**
 * Відкриття шторки пошуку
 */
/** Відкриває шторку пошуку станцій. */
// «Назад» (ui/sheetNav.js) відкриває це вікно знову
registerSheetRestore('searchSheet', () => ({ reopen: () => openSearchSheet() }));

/**
 * @param {{ keepQuery?: boolean }} [opts] keepQuery — повернулися з вкладки «Маршрут»:
 *   лишаємо введений запит і фільтр ліній
 */
export function openSearchSheet({ keepQuery = false } = {}) {
  let searchSheet    = document.getElementById('searchSheet');
  const fresh        = !searchSheet;

  if (!searchSheet) {
    searchSheet = document.createElement('div');
    searchSheet.id        = 'searchSheet';
    searchSheet.className = 'station-sheet search-station-sheet sheet-scrollable';

    const template = document.getElementById('tpl-search-sheet');
    searchSheet.appendChild(template.content.cloneNode(true));
    document.body.appendChild(searchSheet);

    // Закриття
    document.getElementById('searchClose').addEventListener('click', () => {
      searchSheet._cleanupVP?.();
      searchSheet.style.maxHeight = '';
      document.getElementById('searchInput').blur();
      hideSheet(searchSheet);
    });

    const input            = document.getElementById('searchInput');
    const resultsContainer = document.getElementById('searchResults');

    // Обробка вводу
    let _searchRaf     = null;
    let _lastQuery     = Symbol(); // унікальна мітка, щоб перший раз 100% спрацювало
    let _lastFilterKey = '';
    // Шторка відкривається з порожнім полем — забуваємо минулий запит, інакше
    // та сама адреса з геолокації вдруге не перемалювала б результати
    searchSheet._forgetQuery = () => { _lastQuery = Symbol(); };

    input.addEventListener('input', e => {
      if (_searchRaf) cancelAnimationFrame(_searchRaf);
      _searchRaf = requestAnimationFrame(() => {
        _searchRaf = null;
        
        const q         = e.target.value.trim().toLowerCase();
        const filterKey = [...state.activeLineFilter].sort().join(',');
        
        // Guard: Якщо текст запиту і вибрані гілки не змінилися — нічого не перемальовуємо
        if (q === _lastQuery && filterKey === _lastFilterKey) return;
        
        _lastQuery     = q;
        _lastFilterKey = filterKey;
        
        renderSearchResults(q, resultsContainer, state.activeLineFilter);
      });
    });

    // Вкладки «Пошук» / «Маршрут» у шапці
    searchSheet.querySelector('.sheet-tabs-slot')?.insertAdjacentHTML('afterend', sheetTabsHtml('search'));
    searchSheet.querySelector('.sheet-tabs-slot')?.remove();
    bindSheetTabs(searchSheet, () => {
      input.blur();
      searchSheet._cleanupVP?.();
    });

    // Поточне місцезнаходження → найближча адреса в полі
    const locateBtn = document.getElementById('searchLocateBtn');
    locateBtn.addEventListener('click', () => locateToSearch(input, locateBtn));

    // Фільтри ліній
    document.getElementById('searchLineFilter').addEventListener('click', e => {
      const btn = e.target.closest('.search-line-btn');
      if (!btn) return;
      const line   = btn.dataset.line;
      const allBtn = document.querySelector('.search-line-btn[data-line=""]');

      if (line === '') {
        state.activeLineFilter = new Set();
        document.querySelectorAll('.search-line-btn').forEach(b => b.classList.toggle('is-active', b === btn));
      } else {
        allBtn?.classList.remove('is-active');
        if (state.activeLineFilter.has(line)) state.activeLineFilter.delete(line);
        else state.activeLineFilter.add(line);
        btn.classList.toggle('is-active', state.activeLineFilter.has(line));
        if (state.activeLineFilter.size === 0) {
          state.activeLineFilter = new Set();
          allBtn?.classList.add('is-active');
        }
      }
      renderSearchResults(input.value.trim().toLowerCase(), resultsContainer, state.activeLineFilter);
    });

    // Клік по результату
    resultsContainer.addEventListener('click', e => {
      // «Маршрут» до зупинки наземного транспорту — шторка «Маршрут»
      const stopRoute = e.target.closest('.search-stop-route');
      if (stopRoute) {
        const toStop = Number(stopRoute.dataset.stop);
        input.blur();
        searchSheet._cleanupVP?.();
        import('./routeCalc.js')
          .then(m => m.openRouteSheet({ toStop }))
          .catch(err => console.warn('[search] маршрут не завантажився:', err));
        return;
      }
      // Недавній маршрут — шторка «Маршрут» з тими самими станціями
      const recentR = /** @type {HTMLElement|null} */ (e.target.closest('.search-recent-route'));
      if (recentR) {
        input.blur();
        searchSheet._cleanupVP?.();
        import('./routeCalc.js')
          .then(m => m.openRouteSheet({ from: recentR.dataset.from, to: recentR.dataset.to }))
          .catch(err => console.warn('[search] маршрут не завантажився:', err));
        return;
      }
      // «Маршрут» — звичайне посилання на карти, станцію не відкриваємо
      if (e.target.closest('.search-route')) return;
      // Вулиця без номера будинку — підставляємо її в поле, далі людина дописує номер
      const street = e.target.closest('.search-addr-street');
      if (street) {
        input.value = street.dataset.fill;
        input.focus();
        input.dispatchEvent(new Event('input'));
        return;
      }
      const item = e.target.closest('.search-item');
      if (!item) return;
      document.getElementById('searchInput').blur();
      document.getElementById('searchClose').click();
      const slug = item.dataset.slug;
      setTimeout(() => {
        bus.emit('station:open', { slug });
        bus.emit('map:center-station', { slug });
      }, 200);
    });

    // Кінематичний свайп
    initKinematicSwipe(searchSheet, searchSheet.querySelector('.sheet-body'), () => {
      document.getElementById('searchClose').click();
    });
  }

  // Адаптація під клавіатуру (visualViewport)
  if (window.visualViewport) {
    searchSheet._cleanupVP?.();
    const onVPResize = () => {
      const vp = window.visualViewport;
      const vpTop    = vp.offsetTop ?? 0;
      const vpHeight = vp.height;
      const maxH = vpHeight * 0.92;
      searchSheet.style.maxHeight = `${maxH}px`;
      const keyboardH = window.innerHeight - vpTop - vpHeight;
      searchSheet.style.bottom = `${Math.max(0, keyboardH)}px`;
    };
    onVPResize();
    window.visualViewport.addEventListener('resize', onVPResize);
    window.visualViewport.addEventListener('scroll', onVPResize);
    searchSheet._cleanupVP = () => {
      window.visualViewport.removeEventListener('resize', onVPResize);
      window.visualViewport.removeEventListener('scroll', onVPResize);
      searchSheet.style.bottom = '';
      searchSheet.style.maxHeight = '';
    };
  }

  const input            = document.getElementById('searchInput');
  const resultsContainer = document.getElementById('searchResults');
  
  if (fresh || !keepQuery) {
    state.activeLineFilter = new Set();
    searchSheet.querySelectorAll('.search-line-btn').forEach((b, i) => b.classList.toggle('is-active', i === 0));

    input.value = '';
    searchSheet._forgetQuery?.();
    renderSearchResults('', resultsContainer, new Set());
  }

  const locateOn = isLocateEnabled();
  document.getElementById('searchLocateBtn').hidden = !locateOn;
  input.classList.toggle('has-locate', locateOn);
  if (locateOn) prefetchAddressGeo();

  // Відкриття шторки
  showSheet(searchSheet);
}