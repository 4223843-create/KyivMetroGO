// ══ ПЛАШКА «ПОВІТРЯНА ТРИВОГА» ══
// Поки в Києві тривога (services/airAlert.js), угорі плашка, як «Офлайн»:
// «Повітряна тривога» і що з метро (поле banner правила alert_closures).
// Тап розгортає подробиці (поле banner_more) і окремим абзацом — чим доїхати
// (banner_bus, тим самим кольором, що й рядок banner). Уночі, коли метро не ходить, —
// лише «Повітряна тривога триває …».
// Якщо остання перевірка показала тривогу, а оновити стан не вдається, —
// сіра плашка «Немає свіжих даних про тривогу» з часом останньої перевірки.

import { bus }   from '../core/eventBus.js';
import { state } from '../core/state.js';
import { currentAlertLevel, staleAlertSince, formatAlertDuration, isAlertLineInService } from '../domain/airAlert.js';
import { appNow } from '../core/clock.js';
import { kyivTimeZone } from '../core/kyivZone.js';

let _banner = null;
let _hasMore = false;   // є що розгортати

function _setOpen(open) {
  _banner.classList.toggle('is-open', open);
  _banner.setAttribute('aria-expanded', String(open));
}

// «Повітряна тривога триває 25 хв» — від початку тривоги (created_at в API)
function _alertTitle() {
  const start = state.airAlert?.startedAt;
  const dur = Number.isFinite(start) ? formatAlertDuration(Date.now() - start) : null;
  return dur ? `Повітряна тривога триває ${dur}` : 'Повітряна тривога';
}

const _hhmm = t => new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit', timeZone: kyivTimeZone() });

function _render() {
  const level = currentAlertLevel();
  const since = level ? null : staleAlertSince();
  const rule  = (state.alertClosures || [])[0];
  _banner.hidden = !level && !since;
  _banner.classList.toggle('is-stale', !!since);
  if (_banner.hidden) { _setOpen(false); return; }
  const inService = isAlertLineInService(rule, appNow());
  const [title, line, more, bus] = since
    ? ['Немає свіжих даних про тривогу',
       `Остання перевірка ${_hhmm(since)}: тривога ще тривала`,
       'Не вдається перевірити, чи був відбій' + (inService ? '. Наземна ділянка червоної гілки може не працювати' : ''), '']
    : [_alertTitle(), ...(inService ? [rule?.banner || '', rule?.banner_more || '', rule?.banner_bus || ''] : ['', '', ''])];
  _hasMore = !!(more || bus);
  if (!_hasMore) _setOpen(false);
  _banner.querySelector('strong').textContent = title;
  _banner.querySelector('.air-alert-banner-line').textContent = line;
  _banner.classList.toggle('is-title-only', !line);
  _banner.querySelector('.air-alert-banner-more').textContent = more;
  const busEl = _banner.querySelector('.air-alert-banner-bus');
  busEl.textContent = bus;
  busEl.hidden = !bus;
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
    '<span class="air-alert-banner-bus"></span>';
  _banner.hidden = true;
  document.body.appendChild(_banner);
  _banner.addEventListener('click', () => { if (_hasMore) _setOpen(!_banner.classList.contains('is-open')); });
  bus.on('air-alert:changed', _render);
  // Хвилини тривалості йдуть і без нових даних
  setInterval(() => { if (!_banner.hidden && document.visibilityState === 'visible') _render(); }, 20 * 1000);
  bus.on('data:stations-hydrated', _render);
  _render();
}
