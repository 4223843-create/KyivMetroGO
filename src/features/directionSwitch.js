// ══ ПЕРЕМИКАЧ НАПРЯМКУ В КАРТЦІ СТАНЦІЇ (експеримент, Linka 2026-12-20) ══
// Коли в картці кілька блоків «попередня …», над ними з'являється перемикач
// з назвами попередніх станцій, а видно лише блок обраного напрямку.
// Вмикається в «Налаштування → Картка станції → Перемикач напрямку»; вимкнено —
// картка як раніше, з усіма блоками.
//
// Увесь експеримент — цей файл, виклик applyDirectionSwitch у stationSheet.js,
// рядок у налаштуваннях і стилі «ПЕРЕМИКАЧ НАПРЯМКУ» в 03-station-card.css.
// Щоб прибрати: видалити їх і pref directionSwitch. Рендер картки він не змінює,
// лише ховає зайві блоки класом dir-switch-hidden.

import { getPref } from '../core/prefs.js';

// Обраний напрямок для станції, поки застосунок відкритий
const _chosen = new Map();

const HIDDEN = 'dir-switch-hidden';

/** Назва попередньої станції з підпису блоку («попередня Театральна» → «Театральна»). */
function _dirName(label) {
  const caps = label.querySelector('.dir-name-caps');
  return (caps?.textContent || label.textContent || '').trim();
}

/**
 * @param {HTMLElement} body  #sheetBody щойно перемальованої картки
 * @param {string} slug
 */
export function applyDirectionSwitch(body, slug) {
  body.querySelector('.dir-switch')?.remove();
  if (!getPref('directionSwitch')) return;

  // Блоки з підписом попередньої станції («вихід праворуч» і «кінцева» — без nav-label)
  const blocks = [...body.querySelectorAll(':scope > .direction-block')]
    .filter(b => b.querySelector(':scope > .direction-label.nav-label'));
  if (blocks.length < 2) return;

  const names = blocks.map(b => _dirName(b.querySelector(':scope > .direction-label')));
  let idx = _chosen.get(slug) ?? 0;
  if (idx >= blocks.length) idx = 0;

  const wrap = document.createElement('div');
  wrap.className = 'dir-switch';
  wrap.innerHTML = `<div class="dir-switch-caption">попередня</div><div class="settings-seg dir-switch-seg" role="group" aria-label="Попередня станція"></div>`;
  const seg = wrap.querySelector('.dir-switch-seg');
  names.forEach((name, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'settings-seg-btn';
    btn.textContent = name;
    btn.addEventListener('click', e => {
      e.stopPropagation();
      _chosen.set(slug, i);
      _show(body, blocks, names, i, seg);
    });
    seg.appendChild(btn);
  });
  blocks[0].before(wrap);
  _show(body, blocks, names, idx, seg);
}

function _show(body, blocks, names, idx, seg) {
  blocks.forEach((b, i) => {
    b.classList.toggle(HIDDEN, i !== idx);
    // Назва вже на перемикачі — підпис над вагонами не повторюємо
    b.querySelector(':scope > .direction-label')?.classList.add(HIDDEN);
  });
  [...seg.children].forEach((btn, i) => {
    btn.classList.toggle('is-active', i === idx);
    btn.setAttribute('aria-pressed', String(i === idx));
  });
  // Хрещатик: у «довгому переході» рядки підписані попередньою станцією
  const others = names.filter((_, i) => i !== idx);
  body.querySelectorAll('.long-transfer-exit').forEach(row => {
    const text = row.querySelector('.long-transfer-exit-label')?.textContent || '';
    row.classList.toggle(HIDDEN, others.some(n => text.includes(n)) && !text.includes(names[idx]));
  });
}
