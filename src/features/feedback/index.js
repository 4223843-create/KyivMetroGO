// ══ FEEDBACK — ПУБЛІЧНЕ API ══
// Єдина точка входу для зовнішніх модулів.

import { bus }                                   from '../../core/eventBus.js';
import { state as appState }                     from '../../core/state.js';
import { fbState, resetFbState }                 from './fbState.js';
import { submitFeedback }                        from './fbApi.js';
import { bindFeedbackSheet, markFeedbackDirty }  from './fbEvents.js';
import { getPref } from '../../core/prefs.js';
import { showSheet }                     from '../../ui/sheetNav.js';
import { showToast }                     from '../../ui/toast.js';

export { renderFeedbackPositions }               from './fbRenderer.js';

let _sheetEl    = null;   
let _sheetBound = false;  

function openFeedbackSheet() {
  try {
    _ensureSheetDOM();            
    _resetSheetUI();              
    _openSheetDOM();              
  } catch (err) {
    console.error('[FeedbackSheet] openFeedbackSheet failed:', err);
  }
}

function closeFeedbackSheet() {
  if (!fbState.isDirty) { _forceClose(); return; }

  const fbSlug      = document.getElementById('fbStation')?.value || '';
  const stationName = (fbSlug ? appState.stationsData?.[fbSlug]?.name : '') || '';
  const question = stationName
    ? `Зберегти зміни для станції <span style="white-space:nowrap;font-variant:small-caps;letter-spacing:0.04em;">${stationName}?</span>`
    : 'Зберегти зміни?';

  bus.emit('ui:confirm', {
    message:  question,
    onYes:    () => { submitFeedback(true); _forceClose(); },
    onNo:     () => { resetFbState(); _forceClose(); },
    onCancel: () => {},
  });
}

function _ensureSheetDOM() {
  if (_sheetEl) return;
  _sheetEl = document.createElement('div');
  _sheetEl.id        = 'feedbackSheet';
  _sheetEl.className = 'station-sheet';
  const tpl = document.getElementById('tpl-feedback-sheet');
  _sheetEl.appendChild(tpl.content.cloneNode(true));
  document.body.appendChild(_sheetEl);
  _bindOnce();
}

function _bindOnce() {
  if (_sheetBound) return;
  _sheetBound = true;
  bindFeedbackSheet(_sheetEl, {
    onClose:  closeFeedbackSheet,
    onSubmit: () => submitFeedback(false),
    onDirty:  markFeedbackDirty,
  });
}

function _resetSheetUI() {
  const isLocal = getPref('localOnlyFeedback');
  
  const sheetTitle = document.getElementById('fbSheetTitle');
  if (sheetTitle) {
    sheetTitle.textContent = isLocal ? 'Локальні зміни' : 'Запропонувати зміни';
  }

  const introText = document.getElementById('fbMainIntroText');
  if (introText) {
    introText.innerHTML = isLocal
      ? 'Правки застосовуватимуться лише локально. Ви&nbsp;можете&nbsp;змінити&nbsp;це в&nbsp;налаштуваннях'
      : 'Правки застосуються&nbsp;локально та надійдуть&nbsp;розробнику';
  }

  document.getElementById('fbStation').value       = '';
  document.getElementById('fbLine').value          = '';
  document.getElementById('fbPositions').innerHTML = '';
  document.getElementById('fbResult').innerHTML    = '';
  const changeBtn      = document.getElementById('fbChangeStation');
  const lineFilterWrap = document.getElementById('fbLineFilterWrap');
  const sendBtn        = document.getElementById('fbSend');
  if (changeBtn)      changeBtn.hidden      = true;
  if (lineFilterWrap) lineFilterWrap.hidden = false;
  if (sendBtn) { sendBtn.textContent = 'Застосувати'; sendBtn.disabled = true; sendBtn.style.color = ''; }
  document.querySelector('#fbLineFilter .search-line-btn[data-line=""]')?.click();
}

function _openSheetDOM() {
  showSheet(_sheetEl);
}

function _forceClose() {
  resetFbState();
  bus.emit('sheet:close', { sheetEl: _sheetEl });
}

let _started = false;

/** Підписує шторку правок на bus-події. Повторний виклик нічого не робить. */
export function initFeedback() {
  if (_started) return;
  _started = true;

  bus.on('sheet:open-feedback', openFeedbackSheet);
  bus.on('feedback:close', closeFeedbackSheet);
  bus.on('feedback:dirty-changed', ({ isDirty }) => { appState.hasUnsavedFeedback = isDirty; });
  bus.on('feedback:submit-silent', () => submitFeedback(true));

  // Formspree відхилив лист (вимкнена форма, вичерпаний ліміт) — повтор не допоможе
  bus.on('form:rejected', ({ station } = {}) => {
    showToast(`Не вдалося надіслати лист розробнику${station ? ` (${station})` : ''}`, 5000);
  });

  bus.on('feedback:submit-ui', ({ status, background }) => {
    if (background) return;

    const resultEl = document.getElementById('fbResult');
    const sendBtn  = document.getElementById('fbSend');
    if (!resultEl) return;

    // Кнопка заблокована на час відправки, попередній результат прибрано
    if (status === 'sending') {
      if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = 'Надсилання…'; }
      resultEl.innerHTML = '';
      return;
    }

    if (sendBtn) {
      sendBtn.disabled    = false;
      sendBtn.textContent = 'Застосувати';
    }

    if (status === 'success') {
      resultEl.innerHTML =
        '<p class="fb-note fb-success">✓ Дякуємо! Зміни надіслано та збережено локально</p>';
    } else if (status === 'network-error') {
      // Мережа є, а форма не прийняла (перевантажена, не встигла відповісти) — черга спробує ще раз
      resultEl.innerHTML = navigator.onLine
        ? '<p class="fb-note fb-warn">Не вдалося надіслати. Зміни збережено на пристрої, застосунок спробує ще раз</p>'
        : '<p class="fb-note fb-warn">Немає зʼєднання з інтернетом. Зміни збережено на пристрої, ' +
          'їх буде надіслано, щойно зʼявиться мережа</p>';
    } else if (status === 'rejected') {
      resultEl.innerHTML =
        '<p class="fb-note fb-warn">Зміни збережено на пристрої, але надіслати їх розробнику не вдалося</p>';
    } else if (status === 'local-only') {
      resultEl.innerHTML =
        '<p class="fb-note fb-success">✓ Зміни збережено локально</p>';
    }
  });
}
