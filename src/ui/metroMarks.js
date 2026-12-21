// ══ «МЕТРО <СТАНЦІЯ>» В ОПИСАХ ВИХОДІВ ══
// Замість слова «метро» перед назвою станції — круглий знак кольору її гілки:
// «● Театральна» (Linka, 2026-12-10). Слово «метро» лишається для читачів екрана.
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

/** «метро X» → знак гілки станції X і назва. */
export function markMetroStations(html) {
  const text = String(html ?? '');
  if (!/метро/i.test(text)) return text;
  const { re, byName } = build();
  if (!re) return text;
  return text.replace(re, (m, name) => {
    const line = byName.get(norm(name));
    return line
      ? `<span class="exit-metro exit-metro--${line}"><span class="sr-only">метро </span>${name}</span>`
      : m;
  });
}

// Телефони в тексті виходу («виклик персоналу 044 238 45 27») — посилання tel:,
// щоб подзвонити одним дотиком.
const PHONE = /(^|[^\d+])((?:\+?38[\s-]?)?\(?0\d{2}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2})(?!\d)/g;

/** Обгортає українські номери телефонів у <a href="tel:+380…">. */
export function linkPhones(html) {
  return String(html ?? '').replace(PHONE, (m, pre, tel) => {
    const digits = tel.replace(/\D/g, '').replace(/^(?:38)?0/, '');
    return digits.length === 9 ? `${pre}<a class="exit-tel" href="tel:+380${digits}">${tel}</a>` : m;
  });
}

// Значки транспорту в тексті виходу (з табличок): тап → «автобус», «тролейбус»…
const TEXT_TRANSPORT = { '🚌': 'автобус', '🚎': 'тролейбус', '🚊': 'трамвай', '🚋': 'трамвай', '🚐': 'маршрутка' };
const TEXT_TRANSPORT_RE = /🚌|🚎|🚊|🚋|🚐/u;

/** Обгортає значки транспорту в тексті виходу, щоб на тап показати вид транспорту. */
export function markTransportIcons(html) {
  return String(html ?? '').replace(new RegExp(TEXT_TRANSPORT_RE.source, 'gu'), ch =>
    `<span class="exit-text-transport" role="img" aria-label="${TEXT_TRANSPORT[ch]}" data-kind-label="${TEXT_TRANSPORT[ch]}">${ch}</span>`);
}

/** Чи згадано в тексті виходу транспорт (значки маршрутів або «… транспорт до …»). */
export function exitTextHasTransport(text) {
  const t = String(text ?? '');
  return TEXT_TRANSPORT_RE.test(t) || /(^|[^\p{L}])транспорт(?!\p{L})/iu.test(t);
}

/** Розмітка тексту виходу: знаки станцій метро, значки транспорту і телефони. */
export function exitTextHtml(html) {
  return linkPhones(markTransportIcons(markMetroStations(html)));
}
