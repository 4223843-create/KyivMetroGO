/**
 * Доступність окремих виходів (exits_catalog → exit_numbers[].access):
 *   'lift'  — біля виходу є ліфт на вулицю;
 *   'hoist' — із цього виходу на платформу веде спецпідйомник (часткова доступність).
 */

/**
 * «4» → «вихід 4», [«4», «5»] → «виходи 4 і 5», [«1», «2», «3»] → «виходи 1, 2 і 3».
 * Завжди за зростанням: на Лівобережній вестибюль виходу 2 стоїть у даних перед виходом 1.
 * І без повторів: на Іподромі вихід 1 записано і в його вестибюлі, і біля ліфта.
 */
export function exitNumsPhrase(nums) {
  const sorted = [...new Set(nums)].sort((a, b) => String(a).localeCompare(String(b), 'uk', { numeric: true }));
  if (!sorted.length) return '';
  if (sorted.length === 1) return `вихід ${sorted[0]}`;
  return `виходи ${sorted.slice(0, -1).join(', ')} і ${sorted.at(-1)}`;
}

/** Номери виходів вестибюля з позначкою access === kind. */
export function accessExitNums(exitNumbers, kind = 'hoist') {
  return (exitNumbers ?? [])
    .filter(e => e && typeof e === 'object' && e.access === kind)
    .map(e => String(e.num));
}

/** Підказка на тап по значку спецпідйомника: з номерами виходів, коли вони відомі. */
export function hoistToastText(nums = []) {
  return nums.length
    ? `спецпідйомник (${exitNumsPhrase(nums)}),\nзабезпечує часткову доступність`
    : 'спецпідйомник (забезпечує часткову доступність)';
}

/**
 * Підказка на тап по значку ліфта: з номерами виходів, біля яких є ліфт на вулицю,
 * коли вони відомі. lift_then_stairs (stations.json) — ліфт веде лише до вестибюля,
 * а з нього на вулицю сходи: Деміївська, Бориспільська, Вирлиця (Linka 2026-12-25).
 * @param {any} s
 * @param {string[]} [nums]
 */
export function liftToastText(s, nums = []) {
  if (s?.lift_then_stairs === true) return 'ліфт, далі — сходи';
  return nums.length ? `ліфт (${exitNumsPhrase(nums)})` : 'ліфт';
}

/**
 * Позиція «вагон / двері», що веде до ліфта (або до спецпідйомника, коли withHoists).
 * @param {{ isLift?:boolean, isHoist?:boolean }} p
 * @param {boolean} withHoists
 */
export const isAccessiblePos = (p, withHoists) => !!p && (!!p.isLift || (withHoists && !!p.isHoist));

/**
 * Вестибюлі станції (ключі exits_catalog), до яких від потяга веде ліфт
 * (а з withHoists — і спецпідйомник), хоча б з одного напрямку.
 * @param {any} s
 * @param {boolean} withHoists
 * @returns {Set<string>}
 */
export function accessibleVestibules(s, withHoists) {
  const ids = new Set();
  for (const dir of s?.directions || []) {
    for (const ex of dir.exits || []) {
      if (ex?.id != null && (ex.positions || []).some(p => !p.closed && isAccessiblePos(p, withHoists))) ids.add(String(ex.id));
    }
  }
  return ids;
}

/**
 * Виходи станції (номери), якими від потяга можна дістатися на вулицю ліфтом, а з
 * withHoists — і спецпідйомником: ті, що з позначкою access. Якщо позначок немає
 * (Деміївська: ліфт лише до вестибюля) чи lift_exits_incomplete — місце не всіх ліфтів
 * на вулицю відоме (Іподром) — усі виходи вестибюлів, до яких веде ліфт.
 * @param {any} s
 * @param {boolean} withHoists
 * @returns {Set<string>} порожня — ліфта на станції немає
 */
export function accessibleExits(s, withHoists) {
  const catalog = Object.entries(s?.exits_catalog || {});
  const marked = s?.lift_exits_incomplete === true ? [] : catalog.flatMap(([, v]) => [
    ...accessExitNums(v?.exit_numbers, 'lift'),
    ...(withHoists ? accessExitNums(v?.exit_numbers, 'hoist') : []),
  ]);
  if (marked.length) return new Set(marked);
  const vestibules = accessibleVestibules(s, withHoists);
  return new Set(catalog.filter(([id]) => vestibules.has(id))
    .flatMap(([, v]) => (v?.exit_numbers || []).map(e => String(e.num))));
}

/**
 * Рядок під назвою станції: чим піднятися на вулицю. Пишемо лише те, що є, без
 * «немає ліфта» (Linka 2026-12-24). Ліфт чи спецпідйомник лише в закритих
 * позиціях не рахується. Поле escalator (stations.json) є в усіх станцій, але в
 * старій збереженій копії даних його немає — тоді про ескалатор і сходи не пишемо.
 * escalator_note — уточнення в дужках: «ескалатор (лише до платформи)».
 * stairs: true — на шляху є і сходи, і ескалатор: «сходи, ескалатор» (Виставковий центр).
 * lift_then_stairs: true — ліфт лише до вестибюля: «ліфт, далі — сходи»,
 * «ліфт, ескалатор, далі — сходи» (Деміївська).
 * @param {any} s
 * @param {boolean} withHoists
 * @returns {string} порожній, якщо сказати нічого
 */
export function stationAccessText(s, withHoists) {
  const parts = [];
  const lift = accessibleVestibules(s, false).size > 0;
  const stairsAfterLift = lift && s.lift_then_stairs === true;
  if (lift) parts.push('ліфт');
  else if (accessibleVestibules(s, withHoists).size) parts.push('спецпідйомник');
  if (s?.escalator === true && s.stairs === true) parts.push('сходи');
  if (s?.escalator === true) parts.push(s.escalator_note ? `ескалатор (${s.escalator_note})` : 'ескалатор');
  else if (s?.escalator === false && !stairsAfterLift) parts.push('сходи');
  if (stairsAfterLift) parts.push('далі — сходи');
  return parts.join(', ');
}
