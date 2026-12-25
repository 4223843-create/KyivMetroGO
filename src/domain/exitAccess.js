/**
 * Доступність окремих виходів (exits_catalog → exit_numbers[].access).
 * Поки що відоме значення — 'hoist': із цього виходу на платформу веде
 * спецпідйомник (часткова доступність).
 */

/**
 * «4» → «вихід 4», [«4», «5»] → «виходи 4 і 5», [«1», «2», «3»] → «виходи 1, 2 і 3».
 * Завжди за зростанням: на Лівобережній вестибюль виходу 2 стоїть у даних перед виходом 1.
 */
export function exitNumsPhrase(nums) {
  if (!nums.length) return '';
  if (nums.length === 1) return `вихід ${nums[0]}`;
  const sorted = [...nums].sort((a, b) => String(a).localeCompare(String(b), 'uk', { numeric: true }));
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
 * Рядок під назвою станції: чим піднятися на вулицю. Пишемо лише те, що є, без
 * «немає ліфта» (Linka 2026-12-24). Ліфт чи спецпідйомник лише в закритих
 * позиціях не рахується. Поле escalator (stations.json) є в усіх станцій, але в
 * старій збереженій копії даних його немає — тоді про ескалатор і сходи не пишемо.
 * escalator_note — уточнення в дужках: «ескалатор (лише до платформи)».
 * stairs: true — на шляху є і сходи, і ескалатор: «сходи, ескалатор» (Виставковий центр).
 * @param {any} s
 * @param {boolean} withHoists
 * @returns {string} порожній, якщо сказати нічого
 */
export function stationAccessText(s, withHoists) {
  const parts = [];
  if (accessibleVestibules(s, false).size) parts.push('ліфт');
  else if (accessibleVestibules(s, withHoists).size) parts.push('спецпідйомник');
  if (s?.escalator === true && s.stairs === true) parts.push('сходи');
  if (s?.escalator === true) parts.push(s.escalator_note ? `ескалатор (${s.escalator_note})` : 'ескалатор');
  else if (s?.escalator === false) parts.push('сходи');
  return parts.join(', ');
}
