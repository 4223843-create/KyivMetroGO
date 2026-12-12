// ══ ВЗАЄМОДІЯ З КАРТОЮ ══
// Відповідальність: обробка кліків на SVG-зони станцій,
// накладання та зняття heatmap-штрихування для відвіданих виходів (check-in).

import { state }                  from '../core/state.js';
import { getCheckins, isCheckinMode, isStationCheckinMode, getStationExitStats } from '../domain/checkin.js';
import { bus }                    from '../core/eventBus.js';
import { STORAGE_KEYS, Storage }  from '../core/storage.js';
import { getSlugByLower }         from '../data/stations.js';
import { getPref } from '../core/prefs.js';
import { isStationOutOfService } from '../domain/vestibules.js';
import { updateServiceBreaksOnMap } from './serviceBreaks.js';
import { accessExitNums, hoistToastText } from '../domain/exitAccess.js';
import { showIconLabelToast } from '../ui/iconToast.js';

const inner = document.getElementById('mapInner');
const SVG_NS = 'http://www.w3.org/2000/svg';
const HATCH_GEOMETRY_SELECTOR = 'path, polygon, rect';
const HATCH_OVERLAY_CLASS  = 'ci-visited-hatch-overlay';
const HATCH_LINE_CLASS     = 'ci-visited-hatch-line';
const HATCH_STEP_PX  = 8;

/**
 * Обробляє клік або Enter/Space на SVG-зоні карти.
 * Знаходить slug за id елемента і емітує 'station:open'.
 * @param {MouseEvent|KeyboardEvent} e
 */
export function handleMapInteraction(e) {
  if (!state.stationsData) return;
  if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;

  // Візочок біля станції → «ліфт» чи «спецпідйомник (…)»
  const accIcon = e.target.closest?.('.map-accessibility-icon');
  if (accIcon) {
    e.preventDefault();
    showIconLabelToast(accIcon, accIcon.dataset.toast, Number(accIcon.dataset.toastMs) || 2000);
    return;
  }

  const zone = e.target.closest('[id]');
  if (!zone?.id) return;

  const rawId = zone.id.replace(/\d+$/, '').toLowerCase();
  const slug  = getSlugByLower(rawId);
  if (slug) { e.preventDefault(); bus.emit('station:open', { slug }); }
}

function removeVisitedHatchOverlays(root = inner) {
  root?.querySelectorAll(`.${HATCH_OVERLAY_CLASS}`).forEach(el => el.remove());
}

function round(value) {
  return Math.round(value * 100) / 100;
}

const _hatchLineCache = new WeakMap();

// Кеш зон станцій (будується один раз після renderMapZones)
let _stationZoneEls = null;
function _getStationZoneEls() {
  // Повертаємо кеш, ТІЛЬКИ якщо він не порожній
  if (_stationZoneEls && _stationZoneEls.length > 0) return _stationZoneEls;
  
  const els = [...inner.querySelectorAll('[id]')].filter(el => {
    const rawId = el.id.replace(/\d+$/, '').toLowerCase();
    return !!getSlugByLower(rawId);
  });
  
  // Кешуємо тільки тоді, коли станції реально знайшлися на карті
  if (els.length > 0) {
    _stationZoneEls = els;
  }
  
  return els;
}

/** Скидає кеш зон станцій (викликати після повторного renderMapZones). */
export function invalidateStationZoneCache() { _stationZoneEls = null; }

// ── ТИМЧАСОВО НЕДОСТУПНІ СТАНЦІЇ ──────────────────────────────
// Станція з "temporarily_closed": true сіра на карті. Фарбуємо фігури схеми,
// що лежать усередині прозорих зон станції (плашка, «хвостик», напис), —
// без правок самого SVG. Шматки гілки між станціями лишаються кольоровими.
const CLOSED_CLASS = 'map-station-closed';
const _closedShapesCache = new Map(); // slug → [елементи схеми]

function _stationShapes(slug) {
  if (_closedShapesCache.has(slug)) return _closedShapesCache.get(slug);
  const zones = _getStationZoneEls()
    .filter(el => getSlugByLower(el.id.replace(/\d+$/, '').toLowerCase()) === slug)
    .map(el => el.getBoundingClientRect())
    .filter(r => r.width > 0 && r.height > 0);
  if (!zones.length) return [];

  const union = zones.reduce((u, r) => ({
    left: Math.min(u.left, r.left), top: Math.min(u.top, r.top),
    right: Math.max(u.right, r.right), bottom: Math.max(u.bottom, r.bottom),
  }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
  const tol = 1;

  const shapes = [...inner.querySelectorAll('svg path, svg rect, svg polygon, svg circle')].filter(el => {
    if (/^[RGB]\./.test(el.id)) return false; // самі зони
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    if (r.left < union.left - tol || r.right > union.right + tol ||
        r.top < union.top - tol || r.bottom > union.bottom + tol) return false;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return zones.some(z => cx >= z.left - tol && cx <= z.right + tol && cy >= z.top - tol && cy <= z.bottom + tol);
  });
  if (shapes.length) _closedShapesCache.set(slug, shapes);
  return shapes;
}

/** Сірить на карті станції, що тимчасово не працюють (і знімає з відкритих). */
export function updateClosedStationsOnMap() {
  if (!inner || !state.stationsData || !state.isMapReady) return;
  inner.querySelectorAll(`.${CLOSED_CLASS}`).forEach(el => el.classList.remove(CLOSED_CLASS));
  Object.values(state.stationsData).forEach(s => {
    if (!isStationOutOfService(s)) return;
    const shapes = _stationShapes(s.slug);
    shapes.forEach(el => el.classList.add(CLOSED_CLASS));
    _bringClosedShapesForward(shapes);
  });
}

// Уся плашка закритої станції має бути сірою: у SVG «хвостики» сусідніх
// станцій (Видубичі, Осокорки) заходять на верхню половину плашки Славутича
// і намальовані пізніше. Піднімаємо фігури плашки над такими шматками,
// а назву станції — над власними фігурами. Зони станцій (прозорі, клікабельні)
// не перестрибуємо. Коли всі фігури одного кольору, порядок непомітний.
function _bringClosedShapesForward(shapes) {
  const own = new Set(shapes);
  const overlaps = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  shapes.forEach(el => {
    if (el.hasAttribute('aria-label')) return; // назва станції
    const r = el.getBoundingClientRect();
    let last = null;
    for (let sib = el.nextElementSibling; sib; sib = sib.nextElementSibling) {
      if (/^[RGB]\./.test(sib.id)) break; // далі зони станцій
      if (own.has(sib) || sib.hasAttribute('aria-label')) continue;
      if (!/^(path|rect|polygon|circle|g)$/i.test(sib.tagName)) continue; // g — «хвостики» у групах
      if (sib.querySelector?.('[aria-label], [id^="R."], [id^="G."], [id^="B."]')) continue;
      const o = sib.getBoundingClientRect();
      if (o.width && o.height && overlaps(r, o)) last = sib;
    }
    if (last) last.after(el);
  });
  // Назва лишається над сірою плашкою
  shapes.filter(el => el.hasAttribute('aria-label')).forEach(label => {
    let after = null;
    for (let sib = label.nextElementSibling; sib; sib = sib.nextElementSibling) {
      if (own.has(sib) && !sib.hasAttribute('aria-label')) after = sib;
    }
    if (after) after.after(label);
  });
}

// ── ЦЕНТРУВАННЯ НА СТАНЦІЇ ────────────────────────────────────
// Після вибору станції в пошуку зсуваємо карту так, щоб станція
// опинилась посередині видимої частини — над відкритою карткою.
const MIN_VISIBLE_PX = 120;
const ABOVE_SHEET_GAP_PX = 24;

export function centerMapOnStation(slug) {
  const vp = document.getElementById('mapViewport');
  if (!vp || !slug) return;
  const zones = _getStationZoneEls().filter(el =>
    getSlugByLower(el.id.replace(/\d+$/, '').toLowerCase()) === slug);
  if (!zones.length) return;

  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const el of zones) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    left = Math.min(left, r.left);   top    = Math.min(top, r.top);
    right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
  }
  if (!isFinite(left)) return;

  const vpRect = vp.getBoundingClientRect();
  // Картка виїжджає знизу: беремо її кінцеву висоту, а не поточну позицію в анімації
  const sheet = document.getElementById('stationSheet');
  const sheetTop = sheet?.classList.contains('sheet-open')
    ? window.innerHeight - sheet.offsetHeight
    : Infinity;
  let visTop = vpRect.top, visBottom = Math.min(vpRect.bottom, sheetTop);
  if (visBottom - visTop < MIN_VISIBLE_PX) visBottom = vpRect.bottom;

  const dx = (left + right) / 2 - (vpRect.left + vpRect.right) / 2;
  const dy = (top + bottom) / 2 - (visTop + visBottom) / 2;
  let targetTop = vp.scrollTop + dy;

  // Станції внизу схеми (Теремки, Осокорки) інакше лишились би під карткою.
  // Посередині їх не ставимо (тоді знизу порожньо, а після закриття картки
  // карта стрибає) — лише піднімаємо так, щоб станція стояла над карткою
  _setBottomSpace(vp, 0);
  const maxTop = vp.scrollHeight - vp.clientHeight;
  if (targetTop > maxTop) {
    targetTop = Math.max(maxTop, vp.scrollTop + bottom - (visBottom - ABOVE_SHEET_GAP_PX));
    const extra = Math.ceil(targetTop - maxTop);
    if (extra > 0) _setBottomSpace(vp, extra);
  }

  vp.scrollTo({
    left: vp.scrollLeft + dx,
    top:  targetTop,
    behavior: _reducedMotion() ? 'auto' : 'smooth',
  });
}

let _bottomSpace = 0;
function _setBottomSpace(vp, px) {
  _bottomSpace = px;
  vp.style.paddingBottom = px ? `calc(8dvh + ${px}px)` : '';
}

function _reducedMotion() {
  return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

let _clipIdCounter = 0;

let _hatchRafId = null;

/**
 * Планує накладання heatmap-штрихування на відвідані зони карти.
 * Дедублюється через requestAnimationFrame — безпечно викликати кілька разів поспіль.
 * @param {Element} [root] — за замовчуванням mapInner
 */
export function applyVisitedHatchOverlays(root = inner) {
  if (!root) return;
  if (_hatchRafId !== null) return;
  _hatchRafId = requestAnimationFrame(() => {
    _hatchRafId = null;
    _doApplyHatch(root);
  });
}

function _doApplyHatch(root) {
  removeVisitedHatchOverlays(root);

  const isHatchEnabled = Storage.get(STORAGE_KEYS.CHECKIN_HATCH) !== 'false';
  if (!isHatchEnabled) return;

  const targets = [...root.querySelectorAll('.is-visited-partial, .is-visited-full')]
    .filter(el => el.closest('.is-visited-partial, .is-visited-full') === el);

  if (!targets.length) return;

  const globalScale = _getGlobalSvgScale();

  targets.forEach(target => {
    const shapes = _getValidGeometry(target);
    if (!shapes.length) return;

    const isFull = target.classList.contains('is-visited-full');

    const overlay = document.createElementNS(SVG_NS, 'g');
    overlay.classList.add(HATCH_OVERLAY_CLASS, isFull ? 'ci-hatch-full' : 'ci-hatch-partial');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.setAttribute('focusable', 'false');
    overlay.dataset.hatchFor = target.id || '';

    shapes.forEach(shape => _appendShapeHatch(shape, overlay, isFull, globalScale));
    if (!overlay.childElementCount) return;

    if (target instanceof SVGGElement) {
      target.appendChild(overlay);
    } else {
      target.parentNode?.insertBefore(overlay, target.nextSibling);
    }
  });
  updateServiceBreaksOnMap(root); // штрихування теж має мати проріз тріщини
}

function _getGlobalSvgScale() {
  const ref = inner.querySelector('path, polygon, rect');
  if (!ref) return 1;
  const ctm      = ref.getScreenCTM?.();
  const rawScale = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
  const scale    = (Number.isFinite(rawScale) && rawScale > 0) ? rawScale : 1;

  // Квантуємо масштаб до «сходинок» по 1%, щоб усі фігури в одному
  // проході рендеру завжди бачили однакове значення scale (інакше різні
  // фігури можуть лишитись на різних історичних cStep через 2%-допуск
  // кешу нижче — окрема причина розсинхрону штрихування).
  const QUANT = 0.01;
  return Math.round(scale / QUANT) * QUANT;
}

const _geometryCache = new WeakMap();

function _getValidGeometry(target) {
  if (_geometryCache.has(target)) return _geometryCache.get(target);

  const geometry = target.matches(HATCH_GEOMETRY_SELECTOR)
    ? [target]
    : [...target.querySelectorAll(HATCH_GEOMETRY_SELECTOR)];

  // getBBox() тільки при першому зверненні до target — кешуємо через WeakMap
  const valid = geometry.filter(shape => {
    if (shape.closest(`.${HATCH_OVERLAY_CLASS}`)) return false;
    try { const b = shape.getBBox(); return b.width > 0 && b.height > 0; }
    catch { return false; }
  });

  // Запобіжник: не кешуємо порожній результат (якщо SVG ще не відмалювався)
  if (valid.length > 0) {
    _geometryCache.set(target, valid);
  }
  
  return valid;
}

function _appendShapeHatch(shape, overlay, isFull, globalScale) {
  const cached = _hatchLineCache.get(shape);
  let lines, strokeWidth;

  if (cached && cached.isFull === isFull && cached.scale === globalScale) {
    // Cache hit: нуль getBBox(), нуль layout flush.
    // Точне порівняння безпечне, бо globalScale тепер квантований.
    ({ lines, strokeWidth } = cached);
  } else {
    // Cache miss: рахуємо один раз (один getBBox всередині buildHatchLines)
    ({ lines, strokeWidth } = buildHatchLines(shape, isFull, globalScale));
    _hatchLineCache.set(shape, { isFull, scale: globalScale, lines, strokeWidth });
  }

  if (!lines.length) return;

  const shapeOverlay = document.createElementNS(SVG_NS, 'g');
  const transform    = shape.getAttribute('transform');
  if (transform) shapeOverlay.setAttribute('transform', transform);

  // Монотонний лічильник замість Math.random()
  const clipId   = `ci-clip-${_clipIdCounter++}`;
  const defs     = document.createElementNS(SVG_NS, 'defs');
  const clipPath = document.createElementNS(SVG_NS, 'clipPath');
  clipPath.setAttribute('id', clipId);
  const clipGeometry = shape.cloneNode(false);
  clipGeometry.removeAttribute('id');
  clipGeometry.removeAttribute('class');
  clipGeometry.setAttribute('stroke-width', '1');
  clipGeometry.setAttribute('stroke', 'black');
  clipPath.appendChild(clipGeometry);
  defs.appendChild(clipPath);
  shapeOverlay.appendChild(defs);

  const clippedGroup = document.createElementNS(SVG_NS, 'g');
  clippedGroup.setAttribute('clip-path', `url(#${clipId})`);
  shapeOverlay.appendChild(clippedGroup);
  overlay.appendChild(shapeOverlay);

  lines.forEach(d => {
    const line = document.createElementNS(SVG_NS, 'path');
    line.classList.add(HATCH_LINE_CLASS);
    line.setAttribute('d', d);
    line.setAttribute('stroke-width', String(strokeWidth));
    clippedGroup.appendChild(line);
  });
}

// Оновлена сигнатура: приймає globalScale, щоб не викликати getScreenCTM()
function buildHatchLines(sourceShape, isFull, scale) {
  const box  = sourceShape.getBBox(); // єдиний getBBox() на shape
  // scale передається ззовні — не потрібен getScreenCTM() тут
  const step = HATCH_STEP_PX / scale;
  const pad  = step * 2;

  const minX = box.x - pad, maxX = box.x + box.width  + pad;
  const minY = box.y - pad, maxY = box.y + box.height + pad;

  const cStep    = step * Math.SQRT2;
  const cMin_raw = isFull ? (minX + minY) : (minX - maxY);
  const cMax     = isFull ? (maxX + maxY) : (maxX - minY);
  const cMin     = Math.floor(cMin_raw / cStep) * cStep;

  const lines = [];
  for (let c = cMin; c <= cMax; c += cStep) {
    const x1 = minX, x2 = maxX;
    const y1 = isFull ? (c - x1) : (x1 - c);
    const y2 = isFull ? (c - x2) : (x2 - c);
    lines.push(`M ${round(x1)} ${round(y1)} L ${round(x2)} ${round(y2)}`);
  }
  return { lines, strokeWidth: round(step * 0.35) };
}

/**
 * Оновлює CSS-класи зон карти (.is-visited-full / .is-visited-partial) відповідно
 * до поточного стану check-in. Викликається при 'map:sync-checkins'.
 */
export function syncMapWithCheckins() {
  if (!inner || !state.stationsData) return;

  // Check-in вимкнено — карта без позначок відвіданих станцій
  const checkins = isCheckinMode() ? getCheckins() : {};
  const entries  = Object.values(checkins);
  const visitedExitsBySlug = {};

  for (const entry of Object.values(checkins)) {
    if (!entry.slug) continue;
    if (!visitedExitsBySlug[entry.slug]) visitedExitsBySlug[entry.slug] = new Set();
    // Ключ ОБОВ'ЯЗКОВО включає напрямок (dir): два РІЗНІ фізичні виходи
    // (на різних платформах/напрямках) можуть мати однаковий номер
    // вагона/дверей — це нормально. Без dir у ключі такі виходи
    // колапсують в один запис Set, totalOpenExits (без дедуплікації)
    // лишається більшим за розмір Set, і станція ніколи не отримує
    // is-visited-full, навіть якщо реально відмічені всі виходи.
    visitedExitsBySlug[entry.slug].add(`${entry.dir}|${entry.wagon}|${entry.doors}`);

  }

  // Set для O(1) lookup замість O(V) array.some()
  const visitedNameSet = new Set(
    Object.keys(visitedExitsBySlug)
      .map(slug => state.stationsData[slug]?.name?.replace(/[\s\n\r]/g, '').toLowerCase())
      .filter(Boolean)
  );

  // «За станціями» відмічена станція відвідана повністю — виходи не рахуються
  const byStation = isStationCheckinMode();

  removeVisitedHatchOverlays();

  inner.querySelectorAll('.station-checked-in, .is-visited, .is-visited-partial, .is-visited-full')
    .forEach(el => el.classList.remove('station-checked-in', 'is-visited', 'is-visited-partial', 'is-visited-full'));

  // Кешований список лише зон станцій (не всього SVG)
  _getStationZoneEls().forEach(el => {
    const rawId = el.id.replace(/\d+$/, '').toLowerCase();
    const slug  = getSlugByLower(rawId);
    if (!slug || !visitedExitsBySlug[slug]) return;

    // Той самий підрахунок, що й у журналі check-in (без довгих переходів,
    // з урахуванням дзеркальних виходів)
    const { total, visited } = getStationExitStats(slug, entries);

    el.classList.add(byStation || visited >= Math.max(total, 1)
      ? 'is-visited-full'
      : 'is-visited-partial');
  });

  inner.querySelectorAll('text').forEach(txt => {
    const cleanText = txt.textContent.replace(/[\s\n\r]/g, '').toLowerCase();
    if (cleanText.length <= 2) return;
    // O(1) Set.has() замість O(V) array.some() з substring-matching
    // Повна відповідність достатня: SVG text збігається з нормалізованою назвою
    if (visitedNameSet.has(cleanText)) {
      txt.classList.add('station-checked-in');
      txt.querySelectorAll('tspan').forEach(t => t.classList.add('station-checked-in'));
    }
  });

  applyVisitedHatchOverlays();
  updateMapAccessibilityIcons();
  updateClosedStationsOnMap();
  updateServiceBreaksOnMap(inner);
}

// Значок візочка для SVG-карти (однаковий для всіх гілок)
const MAP_ICON_WHEELCHAIR = {
  viewBox: '0 0 100 100',
  attrs: { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  inner: '<circle cx="66.3" cy="15.6" r="10.3" fill="currentColor" stroke="none"/><circle cx="43.9" cy="67.2" r="21.1" stroke-width="7.2"/><path stroke-width="7" d="m23.6 40.2 8.4-8.8q3-3.2 7.5-3.4l10.5-.4"/><path fill="currentColor" stroke="none" d="M40 24.05c4-.15 7.5-1.15 10.5-1.05q2 .1 4 1.3l9.8 5q2 1.1 2 3.5v3.7L62 47l3.5 5-5.5 6-2-.3a17 17 0 0 0-7-5.9L46 43l3.3-11.5L40 30Z"/><path stroke-width="9.3" d="m63 53.3 17.5.5-2.1 26.5"/>',
};

/**
 * Малює або видаляє знаки доступності біля станцій з ліфтами на SVG-карті.
 */
export function updateMapAccessibilityIcons() {
  if (!inner || !state.stationsData) return;

  // Очищаємо попередні іконки
  inner.querySelectorAll('.map-accessibility-icon').forEach(el => el.remove());

  const mode = getPref('mapAccessibility');
  if (mode === 'none') return;

  const svgEl = inner.querySelector('svg');
  if (!svgEl) return;

  const processedSlugs = new Set();

  _getStationZoneEls().forEach(el => {
    const rawId = el.id.replace(/\d+$/, '').toLowerCase();
    const slug  = getSlugByLower(rawId);
    if (!slug || processedSlugs.has(slug)) return;

    const stData = state.stationsData[slug];
    if (isStationOutOfService(stData)) return; // станція не працює — знак доступності не потрібен
    const positions = (stData?.directions || []).flatMap(d => (d.exits || []).flatMap(e => e.positions || []));
    const lift  = positions.some(p => p.isLift);
    const hoist = mode === 'hoists' && positions.some(p => p.isHoist);

    if (!lift && !hoist) return;
    const hoistNums = hoist
      ? Object.values(stData.exits_catalog || {}).flatMap(v => accessExitNums(v.exit_numbers))
      : [];
    const toast = [lift && 'ліфт', hoist && hoistToastText(hoistNums)].filter(Boolean).join('\n');
    processedSlugs.add(slug);

    const icon = MAP_ICON_WHEELCHAIR;

    try {
      const bbox = el.getBBox();
      if (!bbox || bbox.width <= 0) return;

      const size = round(Math.min(bbox.width, bbox.height) * 0.3);
      const gap  = round(size * 1.1);

      const x = round(bbox.x - size - gap);
      const y = round(bbox.y + (bbox.height - size) / 2);

      const iconGroup = document.createElementNS(SVG_NS, 'svg');
      iconGroup.setAttribute('x', String(x));
      iconGroup.setAttribute('y', String(y));
      iconGroup.setAttribute('width', String(size));
      iconGroup.setAttribute('height', String(size));
      // #mapInner svg { width/height: 100% } з styles.css інакше розтягує вкладений svg на всю карту
      iconGroup.style.width  = `${size}px`;
      iconGroup.style.height = `${size}px`;
      iconGroup.setAttribute('viewBox', icon.viewBox);
      iconGroup.setAttribute('class', 'map-accessibility-icon');
      Object.entries(icon.attrs).forEach(([k, v]) => iconGroup.setAttribute(k, v));
      iconGroup.setAttribute('role', 'img');
      iconGroup.setAttribute('aria-label', toast);
      iconGroup.dataset.toast = toast;
      if (hoist) iconGroup.dataset.toastMs = '5000'; // як у картці: довший текст — 5 с
      // Значок дрібний — невидиме коло довкола нього, щоб легше влучити пальцем
      // (не заходить на саму станцію: відступ до неї більший)
      iconGroup.style.overflow = 'visible';
      iconGroup.innerHTML = '<circle class="map-accessibility-hit" cx="50" cy="50" r="100" fill="transparent" stroke="none"/>' + icon.inner;

      svgEl.appendChild(iconGroup);
    } catch (err) {
      // Ігноруємо помилки BBox
    }
  });
}

let _started = false;

/**
 * Вмикає кліки по станціях на карті та підписки карти на події.
 * Повторний виклик нічого не робить.
 */
export function initMapInteraction() {
  if (_started) return;
  _started = true;

  inner?.addEventListener('click',   handleMapInteraction);
  inner?.addEventListener('keydown', handleMapInteraction);

  // Додане місце не прибираємо при закритті картки (карта стрибнула б униз):
  // воно зникає саме, щойно людина прогорне карту вгору в звичайні межі
  const _mapVp = document.getElementById('mapViewport');
  _mapVp?.addEventListener('scroll', () => {
    if (!_bottomSpace) return;
    if (document.getElementById('stationSheet')?.classList.contains('sheet-open')) return;
    if (_mapVp.scrollTop <= _mapVp.scrollHeight - _mapVp.clientHeight - _bottomSpace) _setBottomSpace(_mapVp, 0);
  }, { passive: true });

  bus.on('map:center-station', ({ slug }) => centerMapOnStation(slug));
  bus.on('map:sync-checkins', syncMapWithCheckins);
  bus.on('data:stations-hydrated', () => {
    invalidateStationZoneCache();
    _closedShapesCache.clear();
    updateMapAccessibilityIcons();
    updateClosedStationsOnMap();
    updateServiceBreaksOnMap(inner);
  });
  bus.on('station:reopened-changed', () => {
    updateMapAccessibilityIcons();
    updateClosedStationsOnMap();
  });
  bus.on('air-alert:changed', () => {
    updateMapAccessibilityIcons();
    updateClosedStationsOnMap();
    bus.emit('station:refresh');
  });
  bus.on('map:update-accessibility', updateMapAccessibilityIcons);
}
