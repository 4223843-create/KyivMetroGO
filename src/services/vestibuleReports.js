// ══ ЛИСТИ ПРО ВІДКРИТІ ВЕСТИБЮЛІ Й СТАНЦІЇ ══
// Черга лежить у Storage (domain/vestibules.js кладе туди запис, коли людина
// натисне «повідомити про відновлення роботи»). Тут — відправка на Formspree
// через REPORT_DELAY_MS, якщо людина не скасувала, і повтори без мережі.

import { bus } from '../core/eventBus.js';
import { FORM_STATION_EDITS as FORMSPREE_URL } from '../core/forms.js';
import { postForm, retryDelay, MAX_QUEUE_AGE_MS } from './formPost.js';
import { readVestibuleReports, saveVestibuleReports, pruneReopened, STATION_KEY } from '../domain/vestibules.js';

export const REPORT_DELAY_MS = 60 * 1000;

function _send(report) {
  return postForm(FORMSPREE_URL, {
    station: report.station,
    changes: report.exitId === STATION_KEY
      ? 'Станція: користувач повідомляє, що вже працює'
      : `Вестибюль ${report.exitId}${report.label ? ` (${report.label})` : ''}: користувач повідомляє, що вже працює`,
  });
}

let _timer    = null;
let _sending  = false;
let _failures = 0;   // невдалі спроби поспіль — для зростаючої паузи

/** Надсилає листи, чия хвилина минула; невдалі лишаються в черзі. */
export async function flushVestibuleReports() {
  if (_sending) return;
  _sending = true;
  try {
    const due = readVestibuleReports().filter(r => Date.now() - r.at >= REPORT_DELAY_MS);
    for (const report of due) {
      // Лист старший за 14 днів чи відхилений Formspree (4xx) — викидаємо
      const expired = Date.now() - report.at >= MAX_QUEUE_AGE_MS;
      const result = expired ? 'rejected' : await _send(report);
      if (result === 'retry') { _failures++; continue; }
      if (result === 'rejected' && !expired) bus.emit('form:rejected', { station: report.station });
      _failures = 0;
      // Перечитуємо: поки йшов запит, людина могла скасувати чи відкрити ще раз
      saveVestibuleReports(readVestibuleReports().filter(r => !(r.key === report.key && r.at === report.at)));
    }
  } finally {
    _sending = false;
    _scheduleFlush();
  }
}

function _scheduleFlush() {
  clearTimeout(_timer);
  _timer = null;
  const reports = readVestibuleReports();
  if (!reports.length) return;
  const nextAt = Math.min(...reports.map(r => r.at + REPORT_DELAY_MS));
  // Час минув, але лист не пішов (немає мережі) — пауза зростає з кожною невдачею
  const wait = nextAt > Date.now() ? nextAt - Date.now() : retryDelay(_failures);
  _timer = setTimeout(flushVestibuleReports, wait);
}

/** Після Storage.init(): дослати те, що лишилося з минулого запуску. */
export function initVestibuleReports() {
  flushVestibuleReports();
  bus.on('vestibule:reports-changed', _scheduleFlush);
  bus.on('data:stations-hydrated', ({ stationsData }) => pruneReopened(stationsData));
  window.addEventListener('online', () => { _failures = 0; flushVestibuleReports(); });
}
