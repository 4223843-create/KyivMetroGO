// ══ КОРОТКЕ ПОВІДОМЛЕННЯ ВНИЗУ ЕКРАНА ══

/** Показує повідомлення на 2,5 с або ms (стиль .dev-mode-toast у styles.css). */
export function showToast(text, ms = 2500) {
  document.querySelectorAll('.app-toast').forEach(t => t.remove());
  const toast = document.createElement('div');
  toast.className = 'dev-mode-toast app-toast';
  toast.textContent = text;
  // Відкритий пошук: під полем вводу, а не над ним — повідомлення стосується
  // стрілки в полі (геолокація), і не накриває саме поле
  const wrap = document.querySelector('#searchSheet.sheet-open .search-input-wrap');
  const r = wrap?.getBoundingClientRect();
  if (r && r.height && r.bottom > 0) toast.style.top = `${Math.round(r.bottom + 8)}px`;
  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('dev-mode-toast-open'));
  setTimeout(() => {
    toast.classList.remove('dev-mode-toast-open');
    setTimeout(() => toast.remove(), 400);
  }, ms);
}
