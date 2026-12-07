// ══ «МЕТРО <СТАНЦІЯ>» В ОПИСАХ ВИХОДІВ ══
// Назву станції в тексті виходу показуємо між вертикальними рисками кольору
// її гілки (як кнопки підтвердження): «метро |Театральна|».
import { state } from '../core/state.js';

let cache = null; // { data, re, byName }

const APOS = /[ʼ'’`]/g;
const norm = s => s.replace(APOS, 'ʼ').toLowerCase();
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function build() {
  const data = state.stationsData;
  if (cache && cache.data === data) return cache;
  const byName = new Map();
  for (const s of Object.values(data || {})) {
    if (s?.name && s.line && !byName.has(norm(s.name))) byName.set(norm(s.name), s.line);
  }
  const alts = [...byName.keys()]
    .sort((a, b) => b.length - a.length)
    .map(n => escRe(n).replace(/ʼ/g, "[ʼ'’`]"));
  const re = alts.length
    ? new RegExp(`(?:ст\\.\\s*)?метро\\s+(${alts.join('|')})(?![\\p{L}\\p{N}])`, 'giu')
    : null;
  cache = { data, re, byName };
  return cache;
}

/** Обгортає «метро X» у span із рисками кольору гілки станції X. */
export function markMetroStations(html) {
  const text = String(html ?? '');
  if (!/метро/i.test(text)) return text;
  const { re, byName } = build();
  if (!re) return text;
  return text.replace(re, (m, name) => {
    const line = byName.get(norm(name));
    return line ? `метро <span class="exit-metro exit-metro--${line}">${name}</span>` : m;
  });
}

// Телефони в тексті виходу («виклик персоналу 044 238 45 27») — посилання tel:,
// щоб подзвонити одним дотиком.
const PHONE = /(?<![\d+])(?:\+?38[\s-]?)?\(?0\d{2}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/g;

/** Обгортає українські номери телефонів у <a href="tel:+380…">. */
export function linkPhones(html) {
  return String(html ?? '').replace(PHONE, m => {
    const digits = m.replace(/\D/g, '').replace(/^(?:38)?0/, '');
    return digits.length === 9 ? `<a class="exit-tel" href="tel:+380${digits}">${m}</a>` : m;
  });
}

/** Розмітка тексту виходу: риски станцій метро і телефони. */
export function exitTextHtml(html) {
  return linkPhones(markMetroStations(html));
}
