// ══ ІНТЕРВАЛИ РУХУ (line_intervals зі stations.json) ══

/**
 * Інтервал [від, до] у секундах у бік terminal на момент now, або null.
 * periods — line_intervals[line]: [{ from:'06:00', weekday:{…}, holiday:{…} }].
 */
export function intervalAt(periods, terminal, now) {
  if (!periods?.length) return null;
  const hh = String(now.getHours()).padStart(2, '0');
  const afterMidnight = now.getHours() < 3;
  const p = periods.find(x => x.from.startsWith(hh))
    ?? (afterMidnight ? periods[periods.length - 1] : hh < periods[0].from ? periods[0] : null);
  if (!p) return null;
  // Після півночі (до 03:00) поїзди ще ходять за розкладом попереднього дня:
  // ніч із п'ятниці на суботу — будній, із неділі на понеділок — вихідний
  const day = (now.getDay() + (now.getHours() < 3 ? 6 : 0)) % 7;
  return p[day === 0 || day === 6 ? 'holiday' : 'weekday']?.[terminal] || null;
}

/** Найбільший інтервал лінії (у будь-який бік) на момент now, секунди, або null. */
export function lineMaxInterval(periods, now) {
  const terminals = new Set((periods || []).flatMap(p => [...Object.keys(p.weekday || {}), ...Object.keys(p.holiday || {})]));
  const his = [...terminals].map(t => intervalAt(periods, t, now)?.[1]).filter(Number.isFinite);
  return his.length ? Math.max(...his) : null;
}
