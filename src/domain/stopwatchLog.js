// ══ СЕКУНДОМІР РОЗРОБНИКА: чисті функції (позначки, текст замірів) ══
// Інтерфейс — features/devmode/stopwatch.js.

/**
 * @typedef {{ label:string, short?:string, kind:string, est:number, confSlug?:string, confKey?:string }} Leg
 * @typedef {{ start:number, from:string, to:string, exit:string|null, legs:Leg[], marks:number[] }} Run
 */

/** «3:07», «1:02:45». */
export function fmtClock(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/**
 * Кроки маршруту → позначки, які треба зробити. У кожної — коротка назва для
 * вибору «що засікаю» і ключ підтвердження часу (крім очікування поїзда).
 */
export function legsFromTrip(trip, nameOf, genOf = nameOf) {
  return trip.steps.map(st => {
    const est = Math.round(st.s);
    const conf = st.confKey ? { confSlug: st.confSlug, confKey: st.confKey } : {};
    switch (st.kind) {
      case 'in':       return { kind: 'in', est, ...conf, label: 'На пероні', short: `вхід, ${nameOf(st.slug)}` };
      case 'wait':     return { kind: 'wait', est, label: 'У поїзді', short: `очікування, ${nameOf(st.slug)}` };
      case 'ride':     return { kind: 'ride', est, ...conf, label: `Вихід з вагона, ${nameOf(st.to)}`, short: `поїзд до ${genOf(st.to)}` };
      case 'transfer': return { kind: 'transfer', est, ...conf, label: `На пероні, ${nameOf(st.to)}`, short: `перехід на ${nameOf(st.to)}` };
      default:         return { kind: 'out', est, ...conf, label: 'На вулиці', short: `вихід, ${nameOf(st.slug)}` };
    }
  });
}

/** Коли натискати «Старт», якщо засікати від кроку leg. */
export function startHint(leg, fromName) {
  switch (leg?.kind) {
    case 'in':       return `Старт — біля дверей вестибюля на станції ${fromName}`;
    case 'wait':     return 'Старт — щойно вийшли на перон';
    case 'ride':     return 'Старт — щойно зайшли в поїзд';
    default:         return 'Старт — щойно вийшли з вагона';
  }
}

/** Наступний вибір кроків: тап по кроку — лише він; тап по другому — проміжок між ними. */
export function nextSelection(sel, i) {
  if (!sel || sel.a !== sel.b || sel.a === i) return { a: i, b: i };
  return { a: Math.min(sel.a, i), b: Math.max(sel.a, i) };
}

/**
 * Що зробити із заміром кроку: близько до оцінки (±15 с) — підтвердити,
 * інакше — уточнити час. Очікування поїзда лише зберігається.
 * @returns {'confirm'|'correct'|null}
 */
export function measureVerdict(leg, measuredSec) {
  if (!leg?.confKey || !Number.isFinite(measuredSec)) return null;
  return Math.abs(measuredSec - leg.est) <= 15 ? 'confirm' : 'correct';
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
      return `${r.legs[i]?.short || r.legs[i]?.kind}: ${fmtClock(t - prev)} (оцінка ${fmtClock((r.legs[i]?.est || 0) * 1000)})`;
    });
    const estTotal = r.legs.slice(0, r.marks.length).reduce((a, l) => a + l.est, 0);
    return `${head}\n  разом ${fmtClock(r.marks[r.marks.length - 1] || 0)} (оцінка ${fmtClock(estTotal * 1000)}); ${parts.join('; ')}`;
  }).join('\n');
}
