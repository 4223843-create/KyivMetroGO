// ══ ПІДКАЗКА НАД ЗНАЧКОМ (тап по ліфту, ескалатору, маршруту, візочку на карті) ══

/**
 * Короткий підпис над елементом el; зникає за durationMs.
 * @param {Element} el
 * @param {string} text
 */
export function showIconLabelToast(el, text, durationMs = 2000) {
  document.querySelectorAll('.icon-info-toast').forEach(t => t.remove());
  const rect  = el.getBoundingClientRect();
  const toast = document.createElement('div');
  toast.className = 'dev-mode-toast dev-mode-toast-open icon-info-toast';
  toast.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    transform: none;
    bottom: auto;
    z-index: 10000;
    width: max-content;
    max-width: calc(100vw - 32px);
    white-space: pre-line;
    visibility: hidden;
  `;
  toast.textContent = text;
  document.body.appendChild(toast);
  // Центруємо над значком, але не виходимо за краї екрана (відступ 16px);
  // довгий текст переноситься, тож висоту міряємо після вставки
  const margin = 16;
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const w = toast.offsetWidth;
  const h = toast.offsetHeight;
  const center = rect.left + rect.width / 2;
  const left = Math.max(margin, Math.min(center - w / 2, vw - margin - w));
  toast.style.left = `${left}px`;
  toast.style.top = `${Math.max(margin, rect.top - h - 6)}px`;
  toast.style.visibility = '';
  setTimeout(() => {
    toast.classList.remove('dev-mode-toast-open');
    setTimeout(() => toast.remove(), 300);
  }, durationMs);
}
