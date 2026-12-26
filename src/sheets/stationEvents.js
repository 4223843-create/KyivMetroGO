// ══ STATION SHEET — EVENT DELEGATION ══
// Один набір listeners на sheetBody, живе весь час сесії.
// WeakMap<Element, GestureState> — auto-GC при innerHTML-заміні.
// Правило: жодного querySelector поза handlers, жодного addEventListener на row-елементи.

import { state }                  from '../core/state.js';
import { TIMING }                 from '../core/timing.js';
import { bus }                    from '../core/eventBus.js';
import { findPosition }           from '../data/positions.js';
import {
  isFav, isExitFav,
  toggleExitFav, replaceExitFav,
} from '../features/favorites/index.js';
import { useHint }              from '../features/hints.js';
import { applyFavPillStyles, renderExitRoutes, renderUnlinkedStops, exitTextWithoutTransport } from './renderStation.js';
import { heartSvg, exitNumColor } from '../ui/components.js';
import { exitTextHtml }           from '../ui/metroMarks.js';
import { accessExitNums, hoistToastText, liftToastText } from '../domain/exitAccess.js';
import { highlightLifts, withHoists } from '../features/liftExits.js';
import { watchIdleRoutes }        from '../features/idleRoutes.js';
import { showIconLabelToast as _showIconLabelToast } from '../ui/iconToast.js';
import { Icons }                  from '../ui/icons.js';
import { isDevMode }              from '../features/devFlags.js';
import { Haptics, NotificationType } from '@capacitor/haptics';
import { showCustomConfirm }      from '../ui/confirm.js';
import { showToast }              from '../ui/toast.js';
import { reopenVestibule, cancelVestibuleReopen,
         reopenStation, cancelStationReopen } from '../domain/vestibules.js';

/** Вихід із позначкою needs_check (підпис зі спільної таблички на кілька
 *  виходів, ще не рознесено по виходах). Показується лише в режимі розробника. */
function exitNeedsCheck(station, num) {
  for (const item of Object.values(station.exits_catalog || {})) {
    for (const ex of item.exit_numbers || []) {
      if (ex.needs_check && String(ex.num) === String(num)) return true;
    }
  }
  return false;
}

// ── Gesture state (auto-GC разом з DOM-елементами) ──────────
/**
 * @typedef {{ longPressId: ReturnType<typeof setTimeout>|null,
 *             tapCount: number,
 *             tapId: ReturnType<typeof setTimeout>|null }} GestureState
 */
/** @type {WeakMap<Element, GestureState>} */
const _gesture = new WeakMap();

function _getGS(el) {
  if (!_gesture.has(el)) _gesture.set(el, { longPressId: null, tapCount: 0, tapId: null });
  return _gesture.get(el);
}

function _cancelLongPress(el) {
  const gs = _gesture.get(el);
  if (!gs) return;
  clearTimeout(gs.longPressId);
  gs.longPressId = null;
}

// ── Toast ────────────────────────────────────────────────────
function _showExitFavToast(row) {
  let existing = row.querySelector('.exit-fav-toast');
  if (existing) {
    existing.classList.remove('fav-note-open');
    setTimeout(() => existing?.remove(), TIMING.TOAST_FADE);
  }
  const toast = document.createElement('div');
  toast.className = 'exit-fav-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.innerHTML =
    '<span class="exit-fav-toast-text">вихід&nbsp;додано<br>до&nbsp;' +
    '<span style="font-variant:small-caps;letter-spacing:0.04em">Вибраного</span></span>';
  row.prepend(toast);
  requestAnimationFrame(() => toast.classList.add('fav-note-open'));
  setTimeout(() => {
    toast.classList.remove('fav-note-open');
    setTimeout(() => toast.remove(), TIMING.TOAST_FADE);
  }, TIMING.TOAST_SHOW);
}

// ── Replace-confirm inline card ──────────────────────────────
function _showExitReplaceConfirm(row, existing, slug, newPos) {
  document.querySelectorAll('.exit-replace-confirm').forEach(el => {
    el.classList.remove('exit-replace-open');
    setTimeout(() => el.remove(), 280);
  });

  const confirmEl = document.createElement('div');
  confirmEl.className = 'exit-replace-confirm';
  confirmEl.innerHTML =
    `<p class="exit-replace-text">Ви вже додали до&nbsp;` +
    `<span style="font-variant:small-caps;letter-spacing:0.04em">Вибраного</span>` +
    ` інший вихід з&nbsp;цієї станції. Замінити на цей?</p>` +
    `<div class="exit-replace-btns">` +
    `<button class="exit-replace-btn confirm-btn-save">Замінити</button>` +
    `<button class="exit-replace-btn confirm-btn-discard">Скасувати</button>` +
    `</div>`;
  row.after(confirmEl);
  requestAnimationFrame(() => confirmEl.classList.add('exit-replace-open'));

  const close = () => {
    confirmEl.classList.remove('exit-replace-open');
    setTimeout(() => confirmEl.remove(), 280);
  };
  // Ці два listeners — не витік: вони живуть рівно стільки, скільки confirmEl
  confirmEl.querySelector('.confirm-btn-save').addEventListener('click', e => {
    e.stopPropagation();
    replaceExitFav(slug, existing, newPos);
    close();
    bus.emit('station:refresh');
  });
  confirmEl.querySelector('.confirm-btn-discard').addEventListener('click', e => {
    e.stopPropagation();
    close();
  });
}




// ── Ядро: toggle exit fav ─────────────────────────────────────
function _triggerExitFav(favTarget, slug, lineColor) {
  const pos = favTarget.dataset.pos;
  if (!pos) return;

  const row    = favTarget.closest('.position-row');
  const result = toggleExitFav(slug, pos);

  if (result.status === 'unknown') return;
  if (result.status === 'replace') {
    _showExitReplaceConfirm(row, result.existing, slug, pos);
    return;
  }

  const added = result.status === 'added';
  if (row) applyFavPillStyles(row, lineColor, added);
  
  if (added) {
    _showExitFavToast(row);

    // Соковитий подвійний нативний вібровідгук «Успіх»
    Haptics.notification({ type: NotificationType.Success }).catch(() => {});

    useHint('exitFav', state.stationsData?.[slug]);
  }

  // Оновлюємо серце в шапці (тепер цей блок чітко всередині функції)
  const favBtnBar = document.querySelector(`.fav-btn-bar[data-slug="${slug}"]`);
  if (favBtnBar) {
    const nowFav = isFav(slug);
    favBtnBar.innerHTML = heartSvg(nowFav, slug, lineColor);
    favBtnBar.classList.toggle('fav-active', nowFav);
  }
}

// ── Панель "виходи за номерами" — виїжджає ЗНИЗУ, розширюючи блок ──
// (той самий "блок" — пігулки, підпис напрямку, пін, значки розробника —
// що й для note/photo/confirm-панелей розробника: вставляємо як сусідній
// елемент ПІСЛЯ рядка, той самий .dev-note-panel-паттерн і той самий
// "закрити всі інші" механізм — щоб дві панелі не намагались відкритись
// одночасно під одним рядком).
// Спрацьовує на ОДИНАРНИЙ тап по .fav-tap-target (довге натискання і
// подвійний тап і далі відповідають за Вибране — не чіпаємо їх).
// Показується лише якщо у станції реально є numbered_exits в даних;
// інакше одинарний тап просто нічого не робить (як і раніше).
const COLLAPSE_ARROW_SVG = `<svg viewBox="0 0 32 10" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8 L16 2 L30 8"/></svg>`;

// «вихід в місто (Хрещатик)» → «Хрещатик»; порожній підпис → «вихід в місто»
function exitLabelText(label) {
  const text = String(label || '').trim();
  if (!text) return 'вихід в місто';
  return text.match(/^вихід в місто \((.+)\)$/)?.[1] ?? text;
}

/** Значок ліфта чи спецпідйомника біля виходу з access — за тими самими налаштуваннями,
 *  що й значки біля вагонів, і з тією самою підказкою на тап. */
function exitAccessMark(item, exitsList) {
  if (item.access === 'lift' && highlightLifts()) {
    return `<span class="pos-lift-mark pos-elevator-mark exit-access-mark" role="img" aria-label="Ліфт" data-toast="${liftToastText(null, accessExitNums(exitsList, 'lift'))}">${Icons.elevator}</span>`;
  }
  if (item.access === 'hoist' && withHoists()) {
    return `<span class="pos-lift-mark pos-hoist-mark exit-access-mark" role="img" aria-label="Спецпідйомник" data-toast="${hoistToastText(accessExitNums(exitsList))}">${Icons.hoist}</span>`;
  }
  return '';
}

/** Текст виходу; значок доступності — в кінці першого рядка, нерозривно з останнім
 *  словом: на вузькому екрані значок не лишається сам у рядку. */
function exitTextWithMark(item, mark) {
  // Транспорт з табличок — під катом «Транспорт ⌄» (Linka, 2026-12-21)
  const text = exitTextWithoutTransport(item.text);
  if (!mark) return exitTextHtml(text);
  const [first, ...rest] = String(text).split('<br>');
  const [, head, word] = exitTextHtml(first).match(/^([\s\S]*?)([^\s<>]*)$/);
  return `${head}<span class="exit-access-tail">${word}${mark}</span>` + (rest.length ? '<br>' + exitTextHtml(rest.join('<br>')) : '');
}

/** Панель виходів розгортається до висоти вмісту (зі зупинками вона буває довгою);
 *  +20 — внутрішні відступи, яких у згорнутої панелі немає. */
function _fitPanel(panel) {
  panel.style.setProperty('--open-h', `${panel.scrollHeight + 20}px`);
}

/** Номер маршруту під пальцем, а повз номер — найближчий: самі номери дрібні. */
function _chipAt(row, { target, clientX, clientY }) {
  const far = el => {
    const r = el.getBoundingClientRect();
    return Math.hypot(clientX - (r.left + r.right) / 2, clientY - (r.top + r.bottom) / 2);
  };
  return target.closest('.exit-route-chip')
    ?? [...row.querySelectorAll('.exit-route-chip')].sort((a, b) => far(a) - far(b))[0];
}

// ── Панель "виходи за номерами" — виїжджає ЗНИЗУ, розширюючи блок ──
// ── Панель "виходи за номерами" ──
function _openNumberedExitsPanel(favTarget, slug, lineColor, { instant = false } = {}) {
  const station = state.stationsData?.[slug];
  if (!station) return;

  const row = favTarget.closest('.position-row');
  if (!row) return;

  const wagon = favTarget.dataset.wagon;
  const doors = favTarget.dataset.doors;

  // 0. Вихід за id позиції; пошук за текстом нижче — запасний варіант
  let targetExit = findPosition(station, favTarget.dataset.pos)?.exit;

  // 1. Пошук текстової мітки напрямку (з поточного блоку або попереднього сусіда)
  const dirBlock = favTarget.closest('.direction-block, .long-transfer-block');
  let labelEl = dirBlock?.querySelector('.direction-label, .transfer-text');
  if (!labelEl && dirBlock?.previousElementSibling) {
    labelEl = dirBlock.previousElementSibling.querySelector('.direction-label, .transfer-text')
      || (dirBlock.previousElementSibling.classList.contains('direction-label') ? dirBlock.previousElementSibling : null);
  }

  const dirName = labelEl?.dataset.name || (labelEl?.classList.contains('transfer-text') ? '__long_transfer__' : labelEl?.textContent.trim()) || '';

  // 2. Знаходимо напрямок за назвою або шукаємо будь-який напрямок, що містить ці вагони/двері
  let targetDir = station.directions?.find(d => d.from === dirName || d.from.trim() === dirName.trim());
  if (!targetDir && station.directions) {
    targetDir = station.directions.find(d =>
      d.exits?.some(ex =>
        ex.positions?.some(p => String(p.wagon).trim() === String(wagon).trim() && String(p.doors).trim() === String(doors).trim())
      )
    );
  }

  // 3. Знаходимо вихід у напрямку (або скан по всій станції як крайній фолбек)
  targetExit ??= targetDir?.exits?.find(ex =>
    ex.positions?.some(p => String(p.wagon).trim() === String(wagon).trim() && String(p.doors).trim() === String(doors).trim())
  );

  if (!targetExit && station.directions) {
    for (const d of station.directions) {
      targetExit = d.exits?.find(ex =>
        ex.positions?.some(p => String(p.wagon).trim() === String(wagon).trim() && String(p.doors).trim() === String(doors).trim())
      );
      if (targetExit) break;
    }
  }

  if (!targetExit) return;

  // 4. Розпаковка списку виходів з урахуванням усіх можливих форматів
  const rawExits = targetExit.numbered_exits || targetExit.exit_numbers || (Array.isArray(station.numbered_exits) ? station.numbered_exits : []);
  const stationNumbered = station.numbered_exits;

  let exitsList = [];

  // Якщо номери виходів посилаються на словник станції (station.numbered_exits)
  if (Array.isArray(rawExits) && rawExits.length > 0 && stationNumbered) {
    if (typeof stationNumbered === 'object' && !Array.isArray(stationNumbered)) {
      const resolved = rawExits.map(key => {
        let text, numStr;
        if (typeof key === 'object' && key !== null) {
          numStr = String(key.num || key.number || key.id || '');
          text = key.text || stationNumbered[numStr] || '';
        } else {
          numStr = String(key).trim();
          text = stationNumbered[numStr] || '';
        }
        return text ? { num: numStr, text: String(text) } : null;
      }).filter(Boolean);

      if (resolved.length > 0) exitsList = resolved;
    } else if (Array.isArray(stationNumbered)) {
      const resolved = rawExits.map((key, idx) => {
        if (typeof key === 'object' && key !== null) {
          return { num: String(key.num || key.number || (idx + 1)), text: String(key.text || '') };
        }
        const numIdx = parseInt(key) - 1;
        const text = !isNaN(numIdx) && stationNumbered[numIdx] ? stationNumbered[numIdx] : (typeof key === 'string' && isNaN(Number(key)) ? key : '');
        return text ? { num: String(key), text: String(text) } : null;
      }).filter(Boolean);

      if (resolved.length > 0) exitsList = resolved;
    }
  }

  // Якщо rawExits самі містять об'єкти чи текстові описи
  if (exitsList.length === 0 && Array.isArray(rawExits) && rawExits.length > 0) {
    // Без опису вулиці (Хрещатик, Майдан, Дніпро, Гідропарк) — підпис виходу
    const fallbackText = exitLabelText(targetExit.label);
    exitsList = rawExits.map((item, index) => {
      if (typeof item === 'object' && item !== null) {
        return {
          num: String(item.num || item.number || (index + 1)),
          text: String(item.text || '').trim() || fallbackText,
          access: item.access,
          closed: !!item.temporarily_closed
        };
      }
      return {
        num: String(index + 1),
        text: String(item)
      };
    }).filter(item => item.text && item.text.trim() !== '');
  }

  if (!exitsList.length) return;

  // 5. Відкриття / закриття панелі. Панель вставляється ПЕРЕД рядком (або перед
  // підписом напрямку над ним) — там і шукаємо вже відкриту.
  const anchor = row.previousElementSibling?.classList.contains('direction-label')
    ? row.previousElementSibling
    : row;
  const prev = anchor.previousElementSibling;
  if (prev?.classList.contains('dev-note-panel') && prev.dataset.type === 'numbered-exits'
      && prev.classList.contains('panel-open')) {
    prev.classList.remove('panel-open');
    setTimeout(() => prev.remove(), 280);
    return;
  }

  // Постійну панель нотатки станції (#devStationNotePanel) лише закриваємо:
  // якщо її видалити з DOM, кнопка нотатки до перезапуску нічого не відкриває.
  document.querySelectorAll('.dev-note-panel').forEach(p => {
    p.classList.remove('panel-open');
    if (p.id !== 'devStationNotePanel') setTimeout(() => p.remove(), 280);
  });

  const panel = document.createElement('div');
  panel.className = 'dev-note-panel pos-numbered-exits';
  panel.dataset.type = 'numbered-exits';
  // Номер пігулки серед усіх у картці — щоб відновити панель після перемальовування
  const sheetBodyEl = favTarget.closest('.sheet-body');
  panel.dataset.targetIdx = String([...(sheetBodyEl?.querySelectorAll('.fav-tap-target') ?? [])].indexOf(favTarget));
  const devNeedsCheck = isDevMode();
  panel.innerHTML =
    exitsList.map(item =>
      `<div class="pos-numbered-exit-row${item.closed ? ' exit-temp-closed' : ''}"><span class="pos-numbered-exit-num" style="color:${exitNumColor(lineColor)}">${item.num}</span><span class="pos-numbered-exit-text">${item.closed ? '<span class="exit-closed-note">тимчасово не працює</span>' : ''}${exitTextWithMark(item, exitAccessMark(item, exitsList))}${devNeedsCheck && exitNeedsCheck(station, item.num) ? '<span class="exit-needs-check">потребує уточнення</span>' : ''}</span>${renderExitRoutes(station, item.num, item.text)}</div>`
    ).join('') +
    renderUnlinkedStops(station) +
    `<button type="button" class="pos-numbered-exits-collapse" aria-label="Згорнути">${COLLAPSE_ARROW_SVG}</button>`;

  const dirLabel = row.previousElementSibling?.classList.contains('direction-label')
    ? row.previousElementSibling
    : row;
  dirLabel.before(panel);
  _fitPanel(panel);
  // Рядки «зараз не ходять»: години маршрутів ще вантажаться, а далі минає час
  watchIdleRoutes(panel, () => {
    const fresh = document.createElement('template');
    fresh.innerHTML = exitsList.map(item => renderExitRoutes(station, item.num, item.text)).join('') + renderUnlinkedStops(station);
    const next = fresh.content.querySelectorAll('.exit-more-transport-panel');
    panel.querySelectorAll('.exit-more-transport-panel').forEach((el, i) => {
      if (next[i] && el.innerHTML !== next[i].innerHTML) el.replaceChildren(...next[i].childNodes);
    });
    _fitPanel(panel);
  });
  if (instant) {
    // Відновлення після перемальовування — без анімації розгортання
    panel.style.transition = 'none';
    panel.classList.add('panel-open');
    void panel.offsetHeight;
    panel.style.transition = '';
  } else {
    requestAnimationFrame(() => panel.classList.add('panel-open'));
    useHint('exitNumbers', station);
    // Панель відкривається над пілюлями й може зіпхнути їх за нижній край картки —
    // тоді трохи докручуємо, щоб пілюлі лишились видимі
    setTimeout(() => _revealBelow(row, sheetBodyEl), 320);
  }

  // Дотик на телефон лише відкриває набір номера, а не обробники картки
  panel.querySelectorAll('a.exit-tel').forEach(a => a.addEventListener('click', e => e.stopPropagation()));

  panel.querySelector('.pos-numbered-exits-collapse').addEventListener('click', e => {
    e.stopPropagation();
    panel.classList.remove('panel-open');
    setTimeout(() => panel.remove(), 280);
  });
}

/** Докручує прокручуваний контейнер, щоб el повністю потрапив у видиму зону знизу. */
function _revealBelow(el, scroller) {
  if (!el?.isConnected || !scroller) return;
  const view   = scroller.getBoundingClientRect();
  const bottom = Math.min(view.bottom, window.innerHeight);
  const delta  = el.getBoundingClientRect().bottom - bottom + 12;
  if (delta > 0) scroller.scrollBy({ top: delta, behavior: 'smooth' });
}

/** Номер пігулки, під якою відкрита панель номерів виходів, або -1. */
export function getOpenNumberedExitsIdx(sheetBody) {
  const panel = sheetBody.querySelector('.dev-note-panel.panel-open[data-type="numbered-exits"]');
  return panel ? Number(panel.dataset.targetIdx ?? -1) : -1;
}

/** Відкриває панель номерів виходів під пігулкою з номером idx без анімації. */
export function reopenNumberedExitsPanel(sheetBody, idx, slug, lineColor) {
  const target = sheetBody.querySelectorAll('.fav-tap-target')[idx];
  if (target) _openNumberedExitsPanel(target, slug, lineColor, { instant: true });
}

// ── Головний bind — викликається ОДИН РАЗ ────────────────────
/**
 * @param {HTMLElement} sheetBody
 * @param {() => { slug: string, lineColor: string }} getCtx
 *   Getter повертає актуальний slug та колір на момент події.
 *   Це критично: не передаємо значення, бо вони змінюються між відкриттями.
 */
/** Лист про відкриття йде за хвилину, а без мережі — щойно вона зʼявиться (services/vestibuleReports.js). */
const _reopenedToast = () => showToast(`Розробник отримає повідомлення${navigator.onLine ? ' за хвилину' : ', щойно зʼявиться мережа'}`);

/** Закритий вестибюль: «Відкрити і повідомити розробника» або «Скасувати». */
function _confirmVestibuleReopen(slug, exitId) {
  const station = state.stationsData?.[slug];
  if (!station || !exitId) return;
  const label = station.exits_catalog?.[exitId]?.label || '';
  showCustomConfirm(
    'Вестибюль знову працює?',
    () => {
      reopenVestibule(slug, exitId, { station: station.name, label });
      bus.emit('station:refresh');
      _reopenedToast();
    },
    null, null,
    'Відкрити і повідомити розробника', 'Скасувати',
    'confirm-btn-save confirm-btn-wrap', 'confirm-btn-neutral confirm-btn-wrap',
  );
}

/** Недоступна станція: «Відкрити і повідомити розробника» або «Скасувати». */
function _confirmStationReopen(slug) {
  const station = state.stationsData?.[slug];
  if (!station) return;
  showCustomConfirm(
    'Станція знову працює?',
    () => {
      reopenStation(station);
      bus.emit('station:reopened-changed', { slug });
      bus.emit('station:refresh');
      _reopenedToast();
    },
    null, null,
    'Відкрити і повідомити розробника', 'Скасувати',
    'confirm-btn-save confirm-btn-wrap', 'confirm-btn-neutral confirm-btn-wrap',
  );
}

export function bindSheetGestures(sheetBody, getCtx) {

  // ── Клавіатура: Enter на пілюлях вагона/дверей — у Вибране (огляд коду №21) ──
  sheetBody.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const favTarget = e.target.closest?.('.fav-tap-target');
    if (!favTarget) return;
    e.preventDefault();
    const { slug, lineColor } = getCtx();
    _triggerExitFav(favTarget, slug, lineColor);
  });

  // ── touchstart: початок long-press ──────────────────────────
  sheetBody.addEventListener('touchstart', e => {
    const favTarget = e.target.closest('.fav-tap-target');
    if (!favTarget) return;

    const gs = _getGS(favTarget);
    clearTimeout(gs.longPressId);

    gs.longPressId = setTimeout(() => {
      gs.longPressId = null;
      const { slug, lineColor } = getCtx();
      _triggerExitFav(favTarget, slug, lineColor);
    }, TIMING.LONG_PRESS);

  }, { passive: true });

  // ── touchmove: скасувати long-press (не блокуємо скрол) ─────
  sheetBody.addEventListener('touchmove', e => {
    // Скасовуємо для всіх активних .fav-tap-target в зоні дотику
    // e.target може бути дочірнім елементом — тому .closest()
    const favTarget = e.target.closest('.fav-tap-target');
    if (favTarget) _cancelLongPress(favTarget);
  }, { passive: true });

  // ── touchend: скасувати, якщо не спрацював ──────────────────
  sheetBody.addEventListener('touchend', e => {
    const favTarget = e.target.closest('.fav-tap-target');
    if (favTarget) _cancelLongPress(favTarget);
  }, { passive: true });

  // ── click: double-tap fav + pencil + nav-link ────────────────
  sheetBody.addEventListener('click', e => {
    const { slug, lineColor } = getCtx();

    // 1. Значок підйомника → показати текст про часткову доступність
    const hoistMark = e.target.closest('.pos-hoist-mark');
    if (hoistMark) {
      e.stopPropagation();
      _showIconLabelToast(hoistMark, hoistMark.dataset.toast || hoistToastText(), 5000);
      return;
    }

    // 1b. Значок ліфта → «ліфт (вихід 4)», «ліфт», а де він веде лише до вестибюля — «ліфт, далі — сходи»
    const elevatorMark = e.target.closest('.pos-elevator-mark');
    if (elevatorMark) {
      e.stopPropagation();
      _showIconLabelToast(elevatorMark, elevatorMark.dataset.toast || liftToastText(state.stationsData?.[slug]));
      return;
    }

    // 1c. Значок ескалатора / сходів → підпис «ескалатор» або «сходи»
    const escalatorMark = e.target.closest('.pos-escalator-mark');
    if (escalatorMark) {
      e.stopPropagation();
      _showIconLabelToast(escalatorMark, escalatorMark.dataset.toast || 'ескалатор');
      return;
    }

    // 1c½. Рядок «зараз не ходять»: дотик до номера → куди їде маршрут і коли перший рейс
    const idleRow = e.target.closest('.exit-routes-idle');
    if (idleRow) {
      e.stopPropagation();
      const chip = _chipAt(idleRow, e);
      const kind = document.documentElement.classList.contains('menu-labels-off')
        ? `${chip.closest('.exit-routes-group').dataset.kindLabel} ` : '';
      _showIconLabelToast(chip, kind + chip.dataset.toast, 3500);
      return;
    }

    // 1d. Значок транспорту з номерами (або значок у тексті виходу) → «автобус», «тролейбус»…
    // «Більше тексту» — вид уже написаний словом, тож підказки немає
    const kindEl = e.target.closest('.exit-routes-group, .exit-text-transport');
    if (kindEl) {
      e.stopPropagation();
      const link = e.target.closest('.exit-routes-link, .exit-text-transport');
      if (link && document.documentElement.classList.contains('menu-labels-off')) {
        _showIconLabelToast(link, kindEl.dataset.kindLabel);
      }
      return;
    }

    // 1d'''. «Інший транспорт ⌄» під виходом → розгорнути / згорнути зупинки поруч
    const moreToggle = e.target.closest('.exit-more-transport-toggle');
    if (moreToggle) {
      e.stopPropagation();
      const open = moreToggle.parentElement.classList.toggle('is-open');
      moreToggle.setAttribute('aria-expanded', String(open));
      const panel = moreToggle.closest('.pos-numbered-exits');
      if (panel) _fitPanel(panel);
      return;
    }

    // 1d''. «Пересадки ⌄» → розгорнути / згорнути список пересадок
    const connToggle = e.target.closest('.station-connections-toggle');
    if (connToggle) {
      e.stopPropagation();
      const open = connToggle.parentElement.classList.toggle('is-open');
      connToggle.setAttribute('aria-expanded', String(open));
      return;
    }

    // 1d'. Пересадка з підказкою (вокзал «Дарниця» → «Від Чернігівської трохи ближче»)
    const noteRow = e.target.closest('.station-connection-row[data-note]');
    if (noteRow) {
      e.stopPropagation();
      _showIconLabelToast(noteRow.firstElementChild, noteRow.dataset.note);
      return;
    }

    // 1d½. «повідомити про відновлення роботи» у закритому вестибюлі → підтвердження
    const reopenBtn = e.target.closest('.vestibule-reopen-btn');
    if (reopenBtn) {
      e.stopPropagation();
      _confirmVestibuleReopen(slug, reopenBtn.closest('.vestibule-closed')?.dataset.exitId);
      return;
    }

    // «Станція запрацювала? Повідомте розробника» → підтвердження
    if (e.target.closest('.station-reopen-btn')) {
      e.stopPropagation();
      _confirmStationReopen(slug);
      return;
    }

    // «скасувати відкриття станції» → знову сіра, лист не піде
    if (e.target.closest('.station-undo-btn')) {
      e.stopPropagation();
      const notSent = cancelStationReopen(state.stationsData?.[slug]);
      bus.emit('station:reopened-changed', { slug });
      bus.emit('station:refresh');
      showToast(notSent ? 'Скасовано, повідомлення не надіслано' : 'Скасовано');
      return;
    }

    // «скасувати» під відкритим вестибюлем → знову закритий, лист не піде
    const undoBtn = e.target.closest('.vestibule-undo-btn');
    if (undoBtn) {
      e.stopPropagation();
      const notSent = cancelVestibuleReopen(slug, undoBtn.dataset.exitId);
      bus.emit('station:refresh');
      showToast(notSent ? 'Скасовано, повідомлення не надіслано' : 'Скасовано');
      return;
    }

    // 1e. Діапазон відстані до зупинки → пояснення
    const stopRange = e.target.closest('.exit-stop-range');
    if (stopRange) {
      e.stopPropagation();
      _showIconLabelToast(stopRange, 'залежно від напряму руху');
      return;
    }

    // 1f. Тап по відкритій панелі номерів виходів (поза значками/маршрутами вище) → згорнути
    const exitsPanel = e.target.closest('.dev-note-panel[data-type="numbered-exits"].panel-open');
    if (exitsPanel) {
      e.stopPropagation();
      exitsPanel.classList.remove('panel-open');
      setTimeout(() => exitsPanel.remove(), 280);
      return;
    }

    // 2. Pencil (відредагована позиція → відкрити feedback)
    const pencil = e.target.closest('.pos-edited-mark');
    if (pencil) {
      e.stopPropagation();
      const editSlug = pencil.dataset.slug;
      if (!editSlug) return;
      bus.emit('sheet:open-feedback-for', { slug: editSlug });
      return;
    }

    // 3. Скасувати exit-replace confirm
    if (e.target.closest('.exit-replace-confirm')) return;

    // 4. Nav-label → відкрити іншу станцію
    const navLabel = e.target.closest('.nav-link');
    if (navLabel) {
      const target = navLabel.dataset.target;
      if (target && target !== slug) {
        useHint('neighbour');
        bus.emit('station:open', { slug: target });
      }
      return;
    }

    // 5. Double-tap на .fav-tap-target
    const favTarget = e.target.closest('.fav-tap-target');
    if (!favTarget) return;
    // Ігноруємо кліки по службових елементах всередині target
    if (e.target.closest('.pos-edited-mark, .exit-fav-cancel, .edit-info-panel')) return;

    const gs = _getGS(favTarget);
    gs.tapCount++;
    clearTimeout(gs.tapId);
    gs.tapId = setTimeout(() => {
      // Якщо це був лише один тап (не подвійний) — показуємо виходи за номерами
      if (gs.tapCount === 1) _openNumberedExitsPanel(favTarget, slug, lineColor);
      gs.tapCount = 0;
    }, TIMING.DOUBLE_TAP);

    if (gs.tapCount >= 2) {
      gs.tapCount = 0;
      clearTimeout(gs.tapId);
      _triggerExitFav(favTarget, slug, lineColor);
    }
  });
}

// ── Початкове зафарбовування улюблених при відкритті картки ──
/**
 * Проходиться по всіх .fav-tap-target у sheetBody
 * і підфарбовує ті, що є у exitFavs.
 * Викликається після кожного innerHTML = (без повторного bind).
 *
 * @param {HTMLElement} sheetBody
 * @param {string} slug
 * @param {string} lineColor
 */
export function applyInitialFavStyles(sheetBody, slug, lineColor) {
  sheetBody.querySelectorAll('.fav-tap-target').forEach(favTarget => {
    const row = favTarget.closest('.position-row');
    if (row && isExitFav(slug, favTarget.dataset.pos)) {
      applyFavPillStyles(row, lineColor, true);
    }
  });
}