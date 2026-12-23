// ══ МОДАЛЬНИЙ ДІАЛОГ ПІДТВЕРДЖЕННЯ ══
// Відповідальність: показ кастомного confirm-вікна з анімацією «двері ліфта».
// Запускається або напряму через showCustomConfirm(), або через bus.on('ui:confirm').

import { bus }           from '../core/eventBus.js';
import { runDoorAnimation } from './animations.js';
import { TIMING }           from '../core/timing.js';

/**
 * Показує модальний діалог підтвердження з анімацією «двері ліфта».
 *
 * @param {string}   message   - HTML-текст запитання
 * @param {Function} onYes     - callback для «Зберегти»
 * @param {Function} onNo      - callback для «Не зберігати»
 * @param {Function} onCancel  - callback для «Скасувати» (null = кнопка прихована)
 * @param {string}   yesText   - текст кнопки «так»
 * @param {string}   noText    - текст кнопки «ні»
 * @param {string}   yesClass  - CSS-клас кнопки «так»
 * @param {string}   noClass   - CSS-клас кнопки «ні»
 */
export function showCustomConfirm(
  message, onYes, onNo, onCancel,
  yesText  = 'Зберегти',
  noText   = 'Не зберігати',
  yesClass = 'confirm-btn-save',
  noClass  = 'confirm-btn-discard',
) {
  const overlay = document.createElement('div');
  overlay.className = 'global-confirm-overlay';
  // Діалог для читача екрана й клавіатури: фокус переходить у нього, Tab не
  // виходить за його межі, після закриття фокус повертається (огляд коду №21)
  overlay.innerHTML = `
    <div class="global-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirmText">
      <div class="global-confirm-text" id="confirmText">${message}</div>
      <div class="global-confirm-btns-main">
        <button class="confirm-main-btn ${yesClass}" id="confirmYes">${yesText}</button>
        ${noText ? `<button class="confirm-main-btn ${noClass}" id="confirmNo">${noText}</button>` : ''}
      </div>
      ${onCancel ? `<button class="confirm-text-btn" id="confirmCancel">Скасувати</button>` : ''}
    </div>`;
  document.body.appendChild(overlay);

  const returnFocus = /** @type {HTMLElement|null} */ (document.activeElement);
  const buttons = () => /** @type {HTMLElement[]} */ ([...overlay.querySelectorAll('button')]);
  buttons()[0]?.focus({ preventScroll: true });
  overlay.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const list = buttons();
    const i = list.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : (i + 1) % list.length;
    e.preventDefault();
    list[next]?.focus();
  });

  function animateClose(callback, cancelled = false) {
    // У текстове поле — лише після «Скасувати»: інакше на телефоні блимнула б клавіатура
    const isField = returnFocus?.matches('input, textarea, [contenteditable]');
    if (returnFocus?.isConnected && (cancelled || !isField)) returnFocus.focus({ preventScroll: true });
    const card = overlay.querySelector('.global-confirm-card');
    // Захист: якщо callback є функцією — викликаємо, якщо null (як при скасуванні) — просто закриваємо
    if (!card) { overlay.remove(); if (typeof callback === 'function') callback(); return; }

    const rect = card.getBoundingClientRect();
    card.style.display = 'none';
    overlay.style.transition      = 'background-color 0.35s, backdrop-filter 0.35s';
    overlay.style.backgroundColor = 'transparent';
    overlay.style.backdropFilter  = 'blur(0px)';

    runDoorAnimation(card, rect, callback, overlay);
    setTimeout(() => overlay.remove(), TIMING.DOOR_CLEANUP);
  }

  overlay.querySelector('#confirmYes').addEventListener('click', () => animateClose(onYes));
  // Додано безпечний оператор кліку (?.), якщо кнопки "Ні" немає в HTML
  overlay.querySelector('#confirmNo')?.addEventListener('click',  () => animateClose(onNo));
  overlay.querySelector('#confirmCancel')?.addEventListener('click', () => animateClose(onCancel, true));
}

let _started = false;

/** Підписує діалог підтвердження на 'ui:confirm'. Повторний виклик нічого не робить. */
export function initConfirmDialogs() {
  if (_started) return;
  _started = true;

  // ── Єдиний bus-обробник ──
  // Підтримує розширені параметри (labelYes, labelNo, styleYes, styleNo)
  // для сумісності з bus.emit із settings.js та backup.js.
  bus.on('ui:confirm', (payload) => {
    showCustomConfirm(
      payload.message,
      payload.onYes,
      payload.onNo    ?? null,
      payload.onCancel ?? null,
      payload.labelYes ?? 'Зберегти',
      payload.labelNo  ?? 'Не зберігати',
      payload.styleYes ?? 'confirm-btn-save',
      payload.styleNo  ?? 'confirm-btn-discard',
    );
  });
}
