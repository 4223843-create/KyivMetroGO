// ══ ЩО ПЕРЕВІРИТИ НА СТАНЦІЇ (меню розробника → «Перевірити») ══
// Розкладає stations.json по вестибюлях і виходах: сумнівні місця, закрите,
// таблички. Вагони, двері й нотатки додає devMenuSheet.js — вони не в даних.
// Тут же — позначки «табличку виходу перевірено» (DEV_EXITS_VERIFIED).

/** Мітки виходу. @type {{id:string, label:string, match:(ex:any)=>boolean}[]} */
const EXIT_TAGS = [
  { id: 'needs',   label: 'уточнити підпис', match: ex => ex.needs_check === true }, // спільна табличка на кілька виходів
  { id: 'noPhoto', label: 'немає фото',      match: ex => ex.no_photo === true },
  { id: 'osm',     label: 'підпис з OSM',    match: ex => ex.source === 'osm' },
  // Транспорт з таблички не збігається з зупинками (Linka, 2026-12-21: дослідити)
  { id: 'transport', label: 'перевірити транспорт', match: ex => typeof ex.transport_check === 'string' && ex.transport_check !== '' },
];

/**
 * @typedef {{ key:string, num:string, text:string, suspect:string, tags:string[] }} SignItem
 * @typedef {{ id:string, label:string, closed:string, suspect:string, signs:SignItem[] }} VestibuleItem
 */

/**
 * issues — скільки сумнівних місць; вихід із кількома мітками рахується раз.
 * @param {any} station
 * @returns {{ closed:boolean, suspect:string, vestibules:VestibuleItem[], signKeys:string[], issues:number }}
 */
export function stationChecklist(station) {
  let issues = station.temporarily_closed || station.suspect ? 1 : 0;
  const signKeys = [];

  const vestibules = Object.entries(station.exits_catalog || {}).map(([id, item]) => {
    const state  = item.hidden ? 'прихований у картці' : item.vestibule_closed ? 'закритий' : '';
    const closed = [state, state && item.closed_reason].filter(Boolean).join(': ');
    if (closed || item.suspect) issues++;

    const signs = [...(item.exit_numbers || [])]
      .sort((a, b) => (parseInt(a.num, 10) || 0) - (parseInt(b.num, 10) || 0))
      .map(ex => {
        // Виходів прихованого вестибюля в застосунку немає — лише підозри
        const tags = item.hidden ? [] : EXIT_TAGS.filter(t => t.match(ex)).map(t => t.id === 'transport' ? ex.transport_check : t.label);
        if (tags.length || ex.suspect) issues++;
        const num = String(ex.num || '').trim();
        const key = num && !item.hidden ? `${id}|${num}` : '';
        if (key) signKeys.push(key);
        return { key, num, text: ex.text || '', suspect: ex.suspect || '', tags };
      });
    return { id, label: item.label || '', closed, suspect: item.suspect || '', signs };
  });

  return { closed: !!station.temporarily_closed, suspect: station.suspect || '', vestibules, signKeys, issues };
}

// ── Вагони й двері ────────────────────────────────────────────────────────
// Проблемний рядок: не перевірено зовсім, «−» або «±». «+» і остаточна
// галочка — ні (Linka, 2026-12-10).

/** Стан рядка зі значком «Підтвердження» в картці. @param {{finalConfirmed?:boolean, confirmCount?:number, disputeCount?:number}} c */
export function rowState(c) {
  if (c?.finalConfirmed) return 'final';
  const plus = (c?.confirmCount || 0) > 0, minus = (c?.disputeCount || 0) > 0;
  return plus && minus ? 'mixed' : minus ? 'minus' : plus ? 'plus' : 'none';
}

/** @param {string[]} states — rowState рядків станції */
export function rowIssues(states) {
  const n = s => states.filter(x => x === s).length;
  return { none: n('none'), minus: n('minus'), mixed: n('mixed'), total: n('none') + n('minus') + n('mixed') };
}

// ── Позначки табличок ─────────────────────────────────────────────────────
// Значення на станцію: 'full' | true — усі; { done: ключі, old, count, total } —
// частина; { count, total } — давній лічильник без прив'язки до виходу. Давнє
// число не губиться: лишається в old, доки станцію не перевірено повністю.

/**
 * @param {any} saved — значення зі сховища
 * @param {string[]} keys — signKeys станції
 * @returns {{ done:string[], old:number }}
 */
export function readSigns(saved, keys) {
  if (saved === true || saved === 'full') return { done: [...keys], old: 0 };
  if (Array.isArray(saved?.done)) return { done: keys.filter(k => saved.done.includes(k)), old: saved.old || 0 };
  const count = saved?.count || 0;
  if (count && count >= saved.total) return { done: [...keys], old: 0 };
  return { done: [], old: count };
}

/** Нове значення для сховища після дотику до таблички (undefined — запис не потрібен). */
export function toggleSign(saved, key, keys) {
  const { done, old } = readSigns(saved, keys);
  const next = done.includes(key) ? done.filter(k => k !== key) : [...done, key];
  if (next.length === keys.length) return 'full';
  if (!next.length && !old) return undefined;
  return { done: next, old, count: next.length, total: keys.length };
}
