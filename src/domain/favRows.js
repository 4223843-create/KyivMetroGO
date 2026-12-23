// ══ DOMAIN: РЯДКИ «ВИБРАНОГО» ══
// Рядки в тому порядку й вигляді, як у шторці «Вибраного». Їх показує шторка
// (features/favorites) і передає віджету Android (infra/favWidget.js).
// ПРАВИЛО: жодного DOM.

import { state }                 from '../core/state.js';
import { STORAGE_KEYS, Storage } from '../core/storage.js';
import { FAV_DISPLAY_NAMES, DIR_SHORT_NAMES } from '../core/constants.js';
import { slugByName }            from '../data/stations.js';
import { getFavs, getExitFavs }  from './favorites.js';
import { stationColor }          from './vestibules.js';

/**
 * Рядки «Вибраного» в тому порядку й вигляді, як у шторці: станція, напрямок
 * («попередня …»), збережені виходи. Ними ж живиться віджет Android.
 * @param {string[]} favs
 * @returns {Array<{slug:string, rowId:string, name:string, displayName:string,
 *   dir:string, formattedDir:string, color:string,
 *   exits:Array<{wagon:string, doors:string}>}>}
 */
export function buildFavRows(favs = getFavs()) {
  const exitFavsList = getExitFavs();
  const items        = [];

  favs.forEach(slug => {
    const s = state.stationsData?.[slug];
    if (!s) return;
    const stationExits = exitFavsList.filter(f => f.slug === slug);
    if (!stationExits.length) {
      items.push({ slug, name: s.name, dir: '', color: stationColor(s), exits: [] });
    } else {
      const grouped = {};
      stationExits.forEach(e => {
        if (!grouped[e.dir]) grouped[e.dir] = [];
        grouped[e.dir].push(e);
      });
      Object.entries(grouped).forEach(([dir, eList]) => {
        items.push({ slug, name: s.name, dir, color: stationColor(s), exits: eList });
      });
    }
  });

  items.forEach(item => { item.rowId = `${item.slug}::${item.dir}`; });

  let savedOrder;
  try { savedOrder = JSON.parse(Storage.get(STORAGE_KEYS.FAV_ROWS_ORDER) || '[]'); }
  catch { savedOrder = []; }

  const orderMap      = new Map(savedOrder.map((id, i) => [id, i]));
  const getEffectiveIdx = item => {
    const direct = orderMap.get(item.rowId);
    if (direct !== undefined) return direct;
    for (const [id, i] of orderMap) {
      if (id.startsWith(item.slug + '::')) return i + 0.5;
    }
    return 99999;
  };

  items.sort((a, b) => {
    const va = getEffectiveIdx(a), vb = getEffectiveIdx(b);
    if (va === vb) return a.dir.localeCompare(b.dir);
    return va - vb;
  });

  items.forEach(item => {
    item.displayName  = FAV_DISPLAY_NAMES[item.slug] || item.name;
    item.formattedDir = _formatFavDir(item);
  });
  return items;
}

function _formatFavDir(item) {
  if (!item.dir || item.dir === 'undefined') return '';
  const cleanDir = item.dir.trim();
  const lower    = cleanDir.toLowerCase();
  if (lower === 'кінцева' || lower === 'вихід праворуч') return lower;
  if (lower.includes('довгий перехід')) return 'довгий перехід на Майдан Незалежності';
  const isPrev       = lower.startsWith('попередня');
  let stationName    = cleanDir.replace(/^попередня\s+/i, '').trim();
  const targetSlug   = slugByName(stationName);
  if (targetSlug && FAV_DISPLAY_NAMES[targetSlug]) {
    stationName = FAV_DISPLAY_NAMES[targetSlug];
  } else if (item.exits.length > 1) {
    stationName = DIR_SHORT_NAMES[stationName.toLowerCase()] || stationName;
  }
  return isPrev ? `попередня ${stationName}` : stationName;
}
