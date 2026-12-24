// ══ ВІДЖЕТ «ВИБРАНЕ» НА ГОЛОВНОМУ ЕКРАНІ ANDROID ══
// Сам віджет нативний (android/.../widget/). Застосунок передає йому готові
// рядки «Вибраного» — ті самі, що в шторці: станція, «попередня …», вагон і
// двері — і тему. Віджет не читає stations.json і не рахує нічого сам.
// Дотик по плитці відкриває застосунок з подією «openStation» → картка станції.
// У PWA та на iOS модуль нічого не робить.

import { Capacitor, registerPlugin } from '@capacitor/core';
import { bus }                    from '../core/eventBus.js';
import { state }                  from '../core/state.js';
import { STORAGE_KEYS, Storage }  from '../core/storage.js';
import { CLOSED_STATION_COLOR }   from '../core/constants.js';
import { buildFavRows }           from '../domain/favRows.js';

const FavWidget = registerPlugin('FavWidget');

const _available = () =>
  Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('FavWidget');

// «Палац&nbsp;„Україна“», «…<br>…» → звичайний текст для TextView
function _plain(text) {
  return String(text ?? '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function _rows() {
  return buildFavRows().map(row => {
    const s = state.stationsData?.[row.slug];
    return {
      slug:  row.slug,
      name:  _plain(row.displayName),
      dir:   row.exits.length ? _plain(row.formattedDir) : '',
      line:  row.color === CLOSED_STATION_COLOR ? 'closed' : (s?.line || ''),
      exits: row.exits.map(e => [String(e.wagon ?? ''), String(e.doors ?? '')]),
    };
  });
}

let _timer = null;

/** Оновлює віджет (з невеликою затримкою, щоб серія змін дала одне оновлення). */
export function syncFavWidget() {
  if (!_available()) return;
  clearTimeout(_timer);
  _timer = setTimeout(() => {
    _timer = null;
    if (!state.stationsData) return;
    FavWidget.update({
      rows:  JSON.stringify(_rows()),
      theme: Storage.get(STORAGE_KEYS.THEME) || 'system',
    }).catch(err => console.warn('[favWidget] update failed', err));
  }, 300);
}

let _started = false;

/**
 * Викликає main.js, коли дані станцій уже завантажені.
 * @param {(slug: string) => void} openStation — відкрити картку станції
 */
export function initFavWidget(openStation) {
  if (_started || !_available()) return;
  _started = true;

  bus.on('fav:updated',            syncFavWidget);
  bus.on('fav:externally-updated', syncFavWidget);
  bus.on('fav:reordered',          syncFavWidget);
  bus.on('stations:updated',       syncFavWidget);
  bus.on('theme:changed',          syncFavWidget);
  bus.on('station:reopened-changed', syncFavWidget);
  syncFavWidget();

  // Подія чекає в плагіні, доки її не заберуть, — тож дотик, що запустив застосунок, не губиться
  FavWidget.addListener('openStation', ({ slug }) => {
    if (slug && state.stationsData?.[slug]) openStation(slug);
  });
}
