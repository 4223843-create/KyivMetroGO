// ══ КУДИ ДАЛІ (меню розробника → «Перевірити» → «Далі») ══
// Від поточної станції шукає, куди поїхати перевіряти далі. Час у дорозі —
// грубо, за схемою: перегін, пересадка. Розрив руху (service_breaks)
// долаємо наземним транспортом — дорожче і з позначкою.

export const SPAN_MIN     = 2;  // перегін
export const TRANSFER_MIN = 5;  // пересадка між лініями
export const BREAK_MIN    = 25; // через розрив руху, наземним транспортом

/**
 * @typedef {{ min:number, transfers:number, viaBreak:boolean }} Trip
 * @typedef {{ slug:string, trip:Trip, work:number }} Pick
 */

/** Ребра схеми: slug → [{ to, min, transfer, brk }]. */
export function buildGraph(stations, breaks = []) {
  const brk = new Set(breaks.map(b => [...(b.between || [])].sort().join('|')));
  /** @type {Map<string, {to:string, min:number, transfer:boolean, brk:boolean}[]>} */
  const g = new Map(Object.keys(stations).map(s => [s, []]));
  const add = (a, b, min, transfer, isBreak) => {
    if (!g.has(a) || !g.has(b) || a === b) return;
    if (g.get(a).some(e => e.to === b)) return;
    g.get(a).push({ to: b, min, transfer, brk: isBreak });
    g.get(b).push({ to: a, min, transfer, brk: isBreak });
  };
  for (const [slug, st] of Object.entries(stations)) {
    for (const d of st.directions || []) {
      if (!d.from_slug) continue;
      const isBreak = brk.has([slug, d.from_slug].sort().join('|'));
      add(slug, d.from_slug, isBreak ? BREAK_MIN : SPAN_MIN, false, isBreak);
    }
    for (const item of Object.values(st.exits_catalog || {})) {
      for (const t of [item.transfer_to, ...(item.exit_numbers || []).map(e => e.transfer_to)]) {
        if (t) add(slug, t, TRANSFER_MIN, true, false);
      }
    }
  }
  return g;
}

/** Найшвидша дорога від from до кожної станції: Map slug → Trip. */
export function travelTimes(graph, from) {
  /** @type {Map<string, Trip>} */
  const best = new Map([[from, { min: 0, transfers: 0, viaBreak: false }]]);
  const done = new Set();
  for (;;) {
    let cur = null;
    for (const [s, t] of best) if (!done.has(s) && (!cur || t.min < best.get(cur).min)) cur = s;
    if (!cur) return best;
    done.add(cur);
    const t = best.get(cur);
    for (const e of graph.get(cur) || []) {
      const next = { min: t.min + e.min, transfers: t.transfers + (e.transfer ? 1 : 0), viaBreak: t.viaBreak || e.brk };
      const old = best.get(e.to);
      if (!old || next.min < old.min || (next.min === old.min && next.transfers < old.transfers)) best.set(e.to, next);
    }
  }
}

/**
 * Три пропозиції від станції from.
 * @param {{ graph:Map, from:string, work:(slug:string)=>number, budget:number, skip?:(slug:string)=>boolean }} o
 * @returns {{ nearest:Pick|null, most:Pick|null, chain:{ stops:Pick[], min:number } | null }}
 */
export function suggestNext({ graph, from, work, budget, skip = () => false }) {
  const candidates = (origin, used) => [...travelTimes(graph, origin)]
    .filter(([s, trip]) => !used.has(s) && !skip(s) && trip.min <= budget && work(s) > 0)
    .map(([slug, trip]) => ({ slug, trip, work: work(slug) }));

  const all = candidates(from, new Set([from]));
  const byNear = (a, b) => a.trip.min - b.trip.min || b.work - a.work;
  const byWork = (a, b) => b.work - a.work || a.trip.min - b.trip.min;
  const nearest = [...all].sort(byNear)[0] || null;
  const most = [...all].sort(byWork).find(p => p.slug !== nearest?.slug) || null;

  // Кілька поспіль: щоразу до найближчої зі ще не взятих, доки вистачає часу
  const stops = [];
  const used = new Set([from]);
  let at = from, spent = 0;
  while (stops.length < 4) {
    const next = candidates(at, used).filter(p => spent + p.trip.min <= budget).sort(byNear)[0];
    if (!next) break;
    spent += next.trip.min;
    stops.push(next);
    used.add(next.slug);
    at = next.slug;
  }
  return { nearest, most, chain: stops.length >= 2 ? { stops, min: spent } : null };
}
