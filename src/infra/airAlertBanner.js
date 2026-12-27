// ══ ПЛАШКА «ПОВІТРЯНА ТРИВОГА» ══
// Поки в Києві тривога (services/airAlert.js), угорі плашка, як «Офлайн»:
// «Повітряна тривога» і що з метро (поле banner правила alert_closures).
// Тап розгортає подробиці (поле banner_more) і окремим абзацом — чим доїхати
// (banner_bus, тим самим кольором, що й рядок banner; лише поки автобус їздить, на червоному
// рівні — з умовою «якщо мости відкриті»). Уночі, коли метро не ходить, — рядок про укриття
// (banner_night), у подробицях ще й про вестибюлі (banner_night_more), без автобуса.
// Якщо остання перевірка показала тривогу, а оновити стан не вдається, —
// сіра плашка «Немає свіжих даних про тривогу» з часом останньої перевірки.
// Унизу розгорнутої — середня тривалість тривог за сім днів і, якщо ця тривога вже
// довша за всі інші за сьогодні (кілька днів, тиждень, місяць…), — «Найдовша тривога за …»
// червоним (Linka 2026-12-27; історія — services/airAlert.js).

import { bus }   from '../core/eventBus.js';
import { state } from '../core/state.js';
import { currentAlertLevel, staleAlertSince, formatAlertDuration, isAlertLineInService, ruleAtLevel, alertBannerTexts,
  alertHistoryStats, longestPeriodText } from '../domain/airAlert.js';
import { appNow } from '../core/clock.js';
import { kyivTimeZone } from '../core/kyivZone.js';

let _banner = null;

// «Повітряна тривога триває 25 хв» — від початку тривоги (created_at в API)
function _alertTitle() {
  const start = state.airAlert?.startedAt;
  const dur = Number.isFinite(start) ? formatAlertDuration(Date.now() - start) : null;
  return dur ? `Повітряна тривога триває ${dur}` : 'Повітряна тривога';
}

// «Середня тривалість за сім днів: 52 хв» і «Найдовша тривога за три дні»
function _statsTexts() {
  const start = state.airAlert?.startedAt, alerts = state.airAlertHistory?.alerts;
  if (!Number.isFinite(start) || !alerts?.length) return { avg: '', longest: '' };
  const { avgMs, longestDays } = alertHistoryStats(alerts, start);
  const avg = avgMs !== null && formatAlertDuration(avgMs);
  return {
    avg: avg ? `Середня тривалість за сім днів: ${avg}` : '',
    longest: longestDays ? `Найдовша тривога ${longestPeriodText(longestDays)}` : '',
  };
}

const _hhmm = t => new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit', timeZone: kyivTimeZone() });

function _render() {
  const level = currentAlertLevel();
  const since = level ? null : staleAlertSince();
  const rule  = ruleAtLevel((state.alertClosures || [])[0], level);
  _banner.hidden = !level && !since;
  _banner.classList.toggle('is-stale', !!since);
  if (_banner.hidden) { _banner.classList.remove('is-open'); _banner.setAttribute('aria-expanded', 'false'); return; }
  const inService = isAlertLineInService(rule, appNow());
  const { line, more, bus } = since
    ? { line: `Остання перевірка ${_hhmm(since)}: тривога ще тривала`,
        more: 'Не вдається перевірити, чи був відбій' + (inService ? '. Наземна ділянка червоної гілки може не працювати' : ''),
        bus: '' }
    : alertBannerTexts(rule, inService, appNow());
  _banner.querySelector('strong').textContent = since ? 'Немає свіжих даних про тривогу' : _alertTitle();
  _banner.querySelector('.air-alert-banner-line').textContent = line;
  _banner.querySelector('.air-alert-banner-more').textContent = more;
  const busEl = _banner.querySelector('.air-alert-banner-bus');
  busEl.textContent = bus;
  busEl.hidden = !bus;
  const { avg, longest } = since ? { avg: '', longest: '' } : _statsTexts();
  const avgEl = _banner.querySelector('.air-alert-banner-avg'), longEl = _banner.querySelector('.air-alert-banner-longest');
  avgEl.textContent = avg;
  avgEl.hidden = !avg;
  longEl.textContent = longest;
  longEl.hidden = !longest;
}

/** Додає плашку і стежить за тривогою. Викликає main.js один раз. */
export function initAirAlertBanner() {
  if (_banner) return;
  _banner = document.createElement('button');
  _banner.type      = 'button';
  _banner.id        = 'airAlertBanner';
  _banner.className = 'offline-banner air-alert-banner';
  _banner.setAttribute('aria-live', 'polite');
  _banner.setAttribute('aria-expanded', 'false');
  _banner.innerHTML = '<strong>Повітряна тривога</strong><span class="air-alert-banner-line"></span>' +
    '<span class="offline-banner-more air-alert-banner-more"></span>' +
    '<span class="air-alert-banner-bus"></span>' +
    '<span class="air-alert-banner-longest" hidden></span>' +
    '<span class="air-alert-banner-avg" hidden></span>';
  _banner.hidden = true;
  document.body.appendChild(_banner);
  _banner.addEventListener('click', () => {
    const open = _banner.classList.toggle('is-open');
    _banner.setAttribute('aria-expanded', String(open));
  });
  bus.on('air-alert:changed', _render);
  bus.on('air-alert:history', _render);
  // Хвилини тривалості йдуть і без нових даних
  setInterval(() => { if (!_banner.hidden && document.visibilityState === 'visible') _render(); }, 20 * 1000);
  bus.on('data:stations-hydrated', _render);
  _render();
}
