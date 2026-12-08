// ══ СУМНІВНЕ В ДАНИХ (меню розробника → «Перевірити») ══
// Збирає з stations.json усе, що варто перевірити чи пам'ятати, в один список.
// Один вихід, вестибюль чи станція — один запис, навіть якщо міток кілька
// (напр. підпис з OSM і водночас без фото).

import { vestibuleExitsText } from './vestibules.js';

/** Мітки в порядку чипів. @type {{id:string, label:string, hint:string}[]} */
export const ISSUE_TAGS = [
  { id: 'suspect', label: 'Імовірні помилки', hint: 'Дані, які схожі на помилку, але ще не перевірені на місці' },
  { id: 'needs',   label: 'Уточнити підпис',  hint: 'Підписи зі спільних табличок на кілька виходів, ще не рознесені по виходах' },
  { id: 'noPhoto', label: 'Без фото',         hint: 'Виходи, яких немає на ваших фото (загальні схеми не рахуються)' },
  { id: 'osm',     label: 'З OSM',            hint: 'Підписи виходів, які взято з OpenStreetMap, а не з табличок' },
  { id: 'closed',  label: 'Закрите',          hint: 'Прихований вестибюль не видно в картці — додати його можна лише через меню правок' },
];

/**
 * @typedef {{ title:string, text:string, suspect:string, tags:string[] }} Issue
 */

/**
 * @param {object} station
 * @returns {Issue[]}
 */
export function stationIssues(station) {
  const issues = [];
  const add = (title, text, suspect, tags) => {
    if (suspect) tags.unshift('suspect');
    if (tags.length) issues.push({ title, text: text || '', suspect: suspect || '', tags });
  };

  add('Станція', station.temporarily_closed ? 'тимчасово не працює' : '', station.suspect,
    station.temporarily_closed ? ['closed'] : []);

  for (const item of Object.values(station.exits_catalog || {})) {
    const closed = !!(item.vestibule_closed || item.hidden);
    const exits  = vestibuleExitsText(item);
    const title  = (item.hidden ? 'Прихований вестибюль' : 'Вестибюль')
      + (exits ? `, ${exits}` : '') + (item.label ? ` (${item.label})` : '');
    add(title, closed ? item.closed_reason : '', item.suspect, closed ? ['closed'] : []);

    const numbers = [...(item.exit_numbers || [])]
      .sort((a, b) => (parseInt(a.num, 10) || 0) - (parseInt(b.num, 10) || 0));
    for (const ex of numbers) {
      const tags = [];
      // Прихований вестибюль уже є в «Закрите» — його виходи лише з підозрами
      if (!item.hidden) {
        if (ex.needs_check === true) tags.push('needs');
        if (ex.no_photo === true)    tags.push('noPhoto');
        if (ex.source === 'osm')     tags.push('osm');
      }
      add(ex.num ? `Вихід ${ex.num}` : 'Вихід', ex.text, ex.suspect, tags);
    }
  }
  return issues;
}
