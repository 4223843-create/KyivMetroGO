// ══ ПЛАШКА «ПОВІТРЯНА ТРИВОГА» ══
// Поки в Києві тривога (services/airAlert.js), угорі плашка, як «Офлайн»:
// «Повітряна тривога» і що з метро (поле banner правила alert_closures).
// Тап розгортає подробиці (поле banner_more).

import { bus }   from '../core/eventBus.js';
import { state } from '../core/state.js';
import { currentAlertLevel } from '../domain/airAlert.js';

let _banner = null;

function _render() {
  const level = currentAlertLevel();
  const rule  = (state.alertClosures || [])[0];
  _banner.hidden = !level;
  if (!level) { _banner.classList.remove('is-open'); _banner.setAttribute('aria-expanded', 'false'); return; }
  _banner.querySelector('.air-alert-banner-line').textContent = rule?.banner || '';
  _banner.querySelector('.air-alert-banner-more').textContent = rule?.banner_more || '';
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
    '<span class="offline-banner-more air-alert-banner-more"></span>';
  _banner.hidden = true;
  document.body.appendChild(_banner);
  _banner.addEventListener('click', () => {
    const open = _banner.classList.toggle('is-open');
    _banner.setAttribute('aria-expanded', String(open));
  });
  bus.on('air-alert:changed', _render);
  bus.on('data:stations-hydrated', _render);
  _render();
}
