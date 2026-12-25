// ══ ЧИ ПРАЦЮЄ ЗАРАЗ ЛІНІЯ (schedule зі stations.json) ══

/** «05:33» → хвилини від початку доби; час до 03:00 вважаємо після опівночі. */
export function dayMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return (h < 3 ? h + 24 : h) * 60 + m;
}

/**
 * Лінія працює: від відкриття першої її станції до останнього поїзда.
 * Немає розкладу — вважаємо, що працює.
 * @param {any[]} stations
 * @param {string} line
 * @param {Date} now — київський час (appNow())
 */
export function isLineInService(stations, line, now) {
  const hours = stations.filter(s => s?.line === line && s.schedule).map(s => s.schedule);
  const opens = hours.filter(h => h.open).map(h => dayMinutes(h.open));
  const lasts = hours.flatMap(h => Object.values(h.trains || {})).filter(t => t?.last).map(t => dayMinutes(t.last));
  if (!opens.length || !lasts.length) return true;
  const cur = dayMinutes(`${now.getHours()}:${now.getMinutes()}`);
  return cur >= Math.min(...opens) && cur <= Math.max(...lasts);
}
