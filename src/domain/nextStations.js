// ══ КУДИ ДАЛІ (меню розробника → «Перевірити» → «Далі») ══
// Від поточної станції шукає, куди поїхати перевіряти далі. Час у дорозі —
// грубо, за схемою: перегін, пересадка. Розрив руху (service_breaks)
// долаємо наземним транспортом — година на весь переїзд, з позначкою.
// На кожній станції закладаємо час на перевірку — що рідше ходять поїзди,
// то більше (dwellMin).

import { lineMaxInterval } from './intervals.js';

export const SPAN_MIN     = 2;  // перегін
export const TRANSFER_MIN = 5;  // пересадка між лініями
export const BREAK_MIN    = 60; // через розрив руху, наземним транспортом

/**
 * Хвилин на станції: година пік (поїзди щонайрідше раз на 5 хв) — 10,
 * поїздів менше (до 7 хв) — 15, ще менше чи вночі — 20.
 */
export function dwellMin(periods, now) {
  const sec = lineMaxInterval(periods, now);
  if (sec == null) return 20;
  return sec <= 300 ? 10 : sec <= 420 ? 15 : 20;
}

/**
 * @typedef {{ min:number, transfers:number, viaBreak:boolean }} Trip
 * @typedef {{ slug:string, trip:Trip, work:number, dwell:number }} Pick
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
  // Станція, відрізана розривами з обох боків (Славутич): переїзд крізь неї —
  // один переїзд, а не два
  for (const edges of g.values()) {
    const ends = edges.filter(e => e.brk).map(e => e.to);
    if (ends.length < 2 || ends.length !== edges.filter(e => !e.transfer).length) continue;
    for (const a of ends) for (const b of ends) if (a < b) add(a, b, BREAK_MIN, false, true);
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
 * Три пропозиції від станції from. Час (budget) — дорога плюс перевірка на
 * кожній запропонованій станції: dwell(slug, хвилин від початку) → хвилин.
 * @param {{ graph:Map, from:string, work:(slug:string)=>number, budget:number,
 *   skip?:(slug:string)=>boolean, dwell?:(slug:string, atMin:number)=>number }} o
 * @returns {{ nearest:Pick|null, most:Pick|null, chain:{ stops:Pick[], min:number, ride:number, dwell:number } | null }}
 */
export function suggestNext({ graph, from, work, budget, skip = () => false, dwell = () => 0 }) {
  const candidates = (origin, used, spent = 0) => [...travelTimes(graph, origin)]
    .filter(([s, trip]) => !used.has(s) && !skip(s) && work(s) > 0)
    .map(([slug, trip]) => ({ slug, trip, work: work(slug), dwell: dwell(slug, spent + trip.min) }))
    .filter(p => spent + p.trip.min + p.dwell <= budget);

  const all = candidates(from, new Set([from]));
  const byNear = (a, b) => a.trip.min - b.trip.min || b.work - a.work;
  const byWork = (a, b) => b.work - a.work || a.trip.min - b.trip.min;
  const nearest = [...all].sort(byNear)[0] || null;
  const most = [...all].sort(byWork).find(p => p.slug !== nearest?.slug) || null;

  // Кілька поспіль: щоразу до найближчої зі ще не взятих, доки вистачає часу
  const stops = [];
  const used = new Set([from]);
  let at = from, spent = 0, ride = 0;
  while (stops.length < 8) {
    const next = candidates(at, used, spent).sort(byNear)[0];
    if (!next) break;
    spent += next.trip.min + next.dwell;
    ride += next.trip.min;
    stops.push(next);
    used.add(next.slug);
    at = next.slug;
  }
  return { nearest, most, chain: stops.length >= 2 ? { stops, min: spent, ride, dwell: spent - ride } : null };
}
