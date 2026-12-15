// ══ СЕКУНДОМІР РОЗРОБНИКА: чисті функції (позначки, текст замірів) ══
// Інтерфейс — features/devmode/stopwatch.js.

/**
 * @typedef {{ label:string, kind:string, est:number }} Leg
 * @typedef {{ start:number, from:string, to:string, exit:string|null, legs:Leg[], marks:number[] }} Run
 */

/** «3:07», «1:02:45». */
export function fmtClock(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Кроки маршруту → позначки, які треба зробити. */
export function legsFromTrip(trip, nameOf) {
  return trip.steps.map(st => {
    const est = Math.round(st.s);
    switch (st.kind) {
      case 'in':       return { kind: 'in', est, label: 'На пероні' };
      case 'wait':     return { kind: 'wait', est, label: 'У поїзді' };
      case 'ride':     return { kind: 'ride', est, label: `Вихід з вагона, ${nameOf(st.to)}` };
      case 'transfer': return { kind: 'transfer', est, label: `На пероні, ${nameOf(st.to)}` };
      default:         return { kind: 'out', est, label: 'На вулиці' };
    }
  });
}

/** Текст усіх замірів — щоб переслати й уточнити оцінки. */
export function logText(log, nameOf) {
  return log.map(r => {
    const d = new Date(r.start);
    const when = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ` +
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const head = `${when} ${nameOf(r.from)} → ${nameOf(r.to)}${r.exit ? `, вихід ${r.exit}` : ''}`;
    const parts = r.marks.map((t, i) => {
      const prev = i ? r.marks[i - 1] : 0;
      return `${r.legs[i]?.kind}: ${fmtClock(t - prev)} (оцінка ${fmtClock((r.legs[i]?.est || 0) * 1000)})`;
    });
    const estTotal = r.legs.slice(0, r.marks.length).reduce((a, l) => a + l.est, 0);
    return `${head}\n  разом ${fmtClock(r.marks[r.marks.length - 1] || 0)} (оцінка ${fmtClock(estTotal * 1000)}); ${parts.join('; ')}`;
  }).join('\n');
}
