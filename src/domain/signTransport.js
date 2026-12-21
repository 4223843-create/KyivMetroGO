// ══ ТРАНСПОРТ З ТАБЛИЧОК У ТЕКСТІ ВИХОДУ ══
// Транспорт з табличок метро вписаний у текст виходу (exit_numbers[].text) рядками
// «🚌 22 у бік музею авіації, просп. Валерія Лобановського». У картці його не
// показуємо в описі виходу, а переносимо під кат «Транспорт ⌄» до зупинок
// (Linka, 2026-12-21): маршрут з номером стає чипом своєї зупинки, а напрямок
// з таблички — підказкою по тапу. Текст у даних не змінюється.

const KIND_BY_ICON = { '🚌': 'bus', '🚎': 'trolley', '🚊': 'tram', '🚋': 'tram', '🚐': 'minibus' };
const ICONS_RE = /^\s*((?:(?:🚌|🚎|🚊|🚋|🚐)\s*)+)/u;
const WORD_TRANSPORT_RE = /^\s*(?:\p{L}+\s+)?транспорт(?!\p{L})/iu;
const REF_RE = /^\d+[\p{L}]{0,2}$/u;

/** Рядок тексту виходу — про транспорт з таблички? (починається значком або словом «транспорт») */
export function isTransportLine(line) {
  return ICONS_RE.test(line) || WORD_TRANSPORT_RE.test(line);
}

/** Номер маршруту для порівняння: «97к» = «97К», латинська K = кирилична К. */
export const normRef = r => String(r).trim().toUpperCase()
  .replace(/K/g, 'К').replace(/H/g, 'Н').replace(/T/g, 'Т');

/**
 * «🚌 97, 97к у бік ж/м Новобіличі» → { kinds: ['bus'], refs: ['97', '97к'], dest: 'у бік ж/м Новобіличі' }.
 * Рядок без номерів («🚎 у бік центру», «транспорт у бік Броварів») — refs порожній.
 */
export function parseTransportLine(line) {
  const m = line.match(ICONS_RE);
  const kinds = m ? [...new Set([...m[1].matchAll(/🚌|🚎|🚊|🚋|🚐/gu)].map(x => KIND_BY_ICON[x[0]]))] : [];
  let rest = m ? line.slice(m[0].length) : line.trim();
  const refs = [];
  if (kinds.length === 1) {
    for (;;) {
      const t = rest.match(/^\s*([^\s,]+)(\s*,\s*|\s+|$)/u);
      if (!t || !REF_RE.test(t[1])) break;
      refs.push(t[1]);
      rest = rest.slice(t[0].length);
    }
  }
  return { kinds, refs, dest: rest.trim() };
}

/**
 * Розбирає текст виходу: { text — без рядків транспорту, routes — маршрути з
 * номерами [{kind, ref, dest}], notes — рядки транспорту без номерів (як є) }.
 */
export function splitExitTransport(text) {
  const lines = String(text ?? '').split('<br>');
  const keep = [], routes = [], notes = [];
  for (const line of lines) {
    if (!isTransportLine(line)) { keep.push(line); continue; }
    const p = parseTransportLine(line);
    if (!p.refs.length) { notes.push(line.trim()); continue; }
    for (const ref of p.refs) routes.push({ kind: p.kinds[0], ref, dest: p.dest });
  }
  return { text: keep.join('<br>'), routes, notes };
}
