// ══ ВІДКРИТІ ВИХОДИ ══
// Адреси (addresses.json) і зупинки (ground-stops.json) пораховані до виходів
// заздалегідь і можуть вести до виходу, який зараз не працює: сам вихід
// "temporarily_closed", закритий вестибюль (vestibule_closed) чи прихований (hidden).
// Тоді беремо найближчий відкритий вихід тієї ж станції, а до відстані додаємо
// шлях між виходами (по прямій × 1,3 — як грубу оцінку пішого шляху).

const DETOUR_K = 1.3;

/**
 * @param {any} item — група exits_catalog
 * @param {string} id
 * @param {(item:any, id:string) => boolean} isClosed — закритий вестибюль (з урахуванням «вже працює»)
 */
const _groupOpen = (item, id, isClosed) => !!item && !item.hidden && !isClosed(item, id);

/**
 * Чи працює вихід num станції s.
 * @param {any} s
 * @param {string|number} num
 * @param {(item:any, id:string) => boolean} [isClosed]
 */
export function isExitOpen(s, num, isClosed = item => !!item?.vestibule_closed) {
  const n = String(num);
  let found = false;
  for (const [id, item] of Object.entries(s?.exits_catalog || {})) {
    for (const e of item?.exit_numbers || []) {
      if (String(e.num) !== n) continue;
      found = true;
      if (!e.temporarily_closed && _groupOpen(item, id, isClosed)) return true;
    }
  }
  // Виходу немає в каталозі — не знаємо, що він закритий
  return !found;
}

function _km(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Координати виходу (або іншого виходу того ж вестибюля). */
function _coords(s, n) {
  for (const item of Object.values(s?.exits_catalog || {})) {
    const list = item?.exit_numbers || [];
    if (!list.some(e => String(e.num) === n)) continue;
    const exact = list.find(e => String(e.num) === n && e.coordinates?.length === 2);
    const any = exact || list.find(e => e.coordinates?.length === 2);
    if (any) return any.coordinates;
  }
  return null;
}

/**
 * Відкритий вихід замість num: сам num, якщо працює, інакше найближчий відкритий.
 * @param {any} s
 * @param {string|number} num
 * @param {number} m — пішки до num, м
 * @param {(item:any, id:string) => boolean} [isClosed]
 * @param {Set<string>} [only] лише ці вестибюлі (ключі exits_catalog), наприклад з ліфтом;
 *   немає в них відкритого виходу зі знаними координатами — як без обмеження
 * @returns {{ num:string, m:number } | null} null — відкритих виходів зі знаними координатами немає
 */
export function openExitFor(s, num, m, isClosed = item => !!item?.vestibule_closed, only = undefined) {
  const n = String(num);
  const inOnly = id => !only?.size || only.has(String(id));
  const ownId = Object.entries(s?.exits_catalog || {})
    .find(([, item]) => (item?.exit_numbers || []).some(e => String(e.num) === n))?.[0];
  if (isExitOpen(s, n, isClosed) && (ownId == null || inOnly(ownId))) return { num: n, m };
  const from = _coords(s, n);
  if (!from) return only?.size ? openExitFor(s, num, m, isClosed) : null;
  let best = null;
  for (const [id, item] of Object.entries(s?.exits_catalog || {})) {
    if (!_groupOpen(item, id, isClosed) || !inOnly(id)) continue;
    for (const e of item.exit_numbers || []) {
      if (e.temporarily_closed || e.transfer_to || e.coordinates?.length !== 2) continue;
      const extra = _km(from, e.coordinates) * 1000 * DETOUR_K;
      if (!best || extra < best.extra) best = { num: String(e.num), extra };
    }
  }
  if (!best && only?.size) return openExitFor(s, num, m, isClosed);
  return best ? { num: best.num, m: Math.round(m + best.extra) } : null;
}
