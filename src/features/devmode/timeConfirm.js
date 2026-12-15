// ══ ПІДТВЕРДЖЕННЯ ЧАСУ В ШТОРЦІ «МАРШРУТ» (режим розробника) ══
// Ті самі знаки, що й для вагонів і дверей у картці станції: +1, −1 з
// уточненим часом, 100%; бейдж «+», «−N», «±», галочка. Дані — у тих самих
// підтвердженнях (DEV_CONFIRMATIONS, синхронізуються між пристроями) під
// ключами 'time:…' станції (stepConfirmKey у domain/travelTime.js).
// Уточнений час (найчастіший голос «−1») калькулятор бере замість оцінки.

import { escapeHtml }   from '../../ui/html.js';
import { DEV_CHECK_SVG, DEV_CONFIRM_SVG } from './icons.js';
import { addTimeCorrection, getConfirmationData, incrementConfirmCount, resetConfirmationData,
         setFinalConfirmed, undoLastConfirmAction } from './data.js';

/** «3:05» з секунд. */
const _mmss = sec => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

/**
 * Уточнений час кроку, секунди: медіана голосів «−1» і замірів секундоміра
 * (кожен голос — стільки разів, скільки його віддали), поки немає «100%».
 * @returns {number|null}
 */
export function timeOverride(slug, key) {
  const d = getConfirmationData(slug, key);
  if (d.finalConfirmed) return null;
  const votes = Object.entries(d.corrections || {})
    .flatMap(([k, n]) => Array(Math.max(0, n | 0)).fill(Number(k)))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (!votes.length) return null;
  const m = votes.length >> 1;
  return votes.length % 2 ? votes[m] : Math.round((votes[m - 1] + votes[m]) / 2);
}

/** Вміст кнопки підтвердження — як renderConfirmBtn у картці станції. */
function _paintBtn(btn, slug, key, lineColor) {
  const d = getConfirmationData(slug, key);
  btn.classList.remove('is-final', 'is-text-badge');
  if (d.finalConfirmed) {
    btn.classList.add('is-final');
    btn.innerHTML = DEV_CHECK_SVG;
    btn.style.color = lineColor;
    return;
  }
  const plus = d.confirmCount > 0, minus = d.disputeCount > 0;
  if (!plus && !minus) {
    btn.innerHTML = DEV_CONFIRM_SVG;
    btn.style.color = 'var(--dev-icon)';
    return;
  }
  let text;
  if (plus && !minus) text = d.confirmCount === 1 ? '+' : `+${d.confirmCount}`;
  else if (minus && !plus) text = d.disputeCount === 1 ? '−' : `−${d.disputeCount}`;
  else text = '±';
  btn.classList.add('is-text-badge');
  btn.innerHTML = `<span class="dev-confirm-text${text.length > 1 ? ' has-count' : ''}">${text}</span>`;
  btn.style.color = plus && !minus ? lineColor : 'var(--text)';
}

function _stepperHtml(role, value, label, max) {
  return `<div class="fb-input-wrap">
    <span class="fb-input-label">${label}</span>
    <div class="fb-stepper">
      <button type="button" class="fb-step fb-step-down" data-role="${role}" aria-label="Зменшити ${label}">−</button>
      <span class="fb-step-val" aria-live="polite">${value}</span>
      <button type="button" class="fb-step fb-step-up" data-role="${role}" data-max="${max}" aria-label="Збільшити ${label}">+</button>
    </div>
  </div>`;
}

/**
 * Кнопки підтвердження в кроках маршруту.
 * @param {HTMLElement} list — .route-steps; у кроків data-conf-slug, data-conf-key, data-est
 * @param {string} lineColor
 * @param {() => void} onChange — перерахувати маршрут після зміни
 */
export function attachTimeConfirm(list, lineColor, onChange) {
  list.querySelectorAll('.route-step[data-conf-key]').forEach(li => {
    const el = /** @type {HTMLElement} */ (li);
    const { confSlug: slug, confKey: key } = el.dataset;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dev-confirm-btn route-confirm-btn';
    btn.setAttribute('aria-label', 'Підтвердити чи уточнити час');
    _paintBtn(btn, slug, key, lineColor);
    el.querySelector('.route-step-dot')?.replaceWith(btn);
    btn.addEventListener('click', e => {
      e.stopPropagation();
      _togglePanel(el, slug, key, Number(el.dataset.est) || 0, () => {
        _paintBtn(btn, slug, key, lineColor);
        onChange();
      });
    });
  });
}

function _togglePanel(li, slug, key, estSec, onUpdate) {
  const open = li.querySelector('.dev-confirm-panel');
  document.querySelectorAll('.route-steps .dev-confirm-panel').forEach(p => p.remove());
  if (open) return;

  // Степер стартує з часу, який зараз показано (оцінка або вже уточнений)
  let sec = Math.round(estSec / 5) * 5;
  const panel = document.createElement('div');
  panel.className = 'dev-note-panel dev-confirm-panel panel-open route-confirm-panel';

  const paint = () => {
    const d = getConfirmationData(slug, key);
    const corr = Object.entries(d.corrections || {});
    const net = d.confirmCount - d.disputeCount;
    panel.innerHTML = `
      <div class="dev-confirm-count-line">
        ${d.finalConfirmed
          ? '<b>Остаточно підтверджено (100%)</b>'
          : `Підтверджень: <b>${d.confirmCount}</b>, спростувань: <b>${d.disputeCount}</b> (разом: ${net})`}
      </div>
      ${corr.length ? `<div class="dev-confirm-corrections">${corr.map(([k, n]) =>
        `<div class="dev-confirm-correction-row">${escapeHtml(_mmss(Number(k)))} — ${n} ${n === 1 ? 'раз' : 'рази'}</div>`).join('')}</div>` : ''}
      <div class="dev-note-actions dev-confirm-main-actions">
        <button type="button" class="dev-confirm-final confirm-btn-save" data-act="final">100%</button>
        <button type="button" class="dev-confirm-plus confirm-btn-save" data-act="plus">+1</button>
        <button type="button" class="dev-confirm-minus confirm-btn-discard" data-act="minus">−1</button>
      </div>
      <div class="dev-confirm-fix-wrap is-hidden">
        <div class="fb-pos-inputs route-time-steppers">
          ${_stepperHtml('m', Math.floor(sec / 60), 'хв', 120)}
          ${_stepperHtml('s', String(sec % 60).padStart(2, '0'), 'сек', 55)}
        </div>
        <button type="button" class="dev-confirm-save-fix confirm-btn-save" data-act="save">Зберегти виправлення</button>
      </div>
      <div class="dev-confirm-secondary-actions">
        <button type="button" data-act="undo" ${d.lastAction ? '' : 'disabled'}>Скасувати останню дію</button>
        <button type="button" data-act="reset">Скинути лічильник</button>
      </div>`;
  };

  panel.addEventListener('click', e => {
    e.stopPropagation();
    const t = /** @type {HTMLElement} */ (e.target);
    const step = t.closest('.fb-step');
    if (step) {
      const up = step.classList.contains('fb-step-up');
      if (step.dataset.role === 'm') sec = Math.max(0, Math.min(120 * 60, sec + (up ? 60 : -60)));
      else sec = Math.max(0, sec + (up ? 5 : -5));
      const vals = panel.querySelectorAll('.fb-step-val');
      vals[0].textContent = String(Math.floor(sec / 60));
      vals[1].textContent = String(sec % 60).padStart(2, '0');
      return;
    }
    const act = t.closest('[data-act]')?.getAttribute('data-act');
    switch (act) {
      case 'final': setFinalConfirmed(slug, key); onUpdate(); break;
      case 'plus':  incrementConfirmCount(slug, key); onUpdate(); break;
      case 'minus': panel.querySelector('.dev-confirm-fix-wrap')?.classList.toggle('is-hidden'); break;
      case 'save':  addTimeCorrection(slug, key, sec); onUpdate(); break;
      case 'undo':  undoLastConfirmAction(slug, key); onUpdate(); paint(); break;
      case 'reset': resetConfirmationData(slug, key); onUpdate(); paint(); break;
    }
  });

  paint();
  li.append(panel);
}
