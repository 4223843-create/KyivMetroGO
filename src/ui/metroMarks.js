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
