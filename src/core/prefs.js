// ══ НАЛАШТУВАННЯ КОРИСТУВАЧА ══
// Один перелік налаштувань із типами й значеннями за замовчуванням. Решта
// коду читає getPref('showIntervals') і отримує boolean чи одне з дозволених
// значень, а не порівнює рядки 'true'/'false' зі сховища. Формат у сховищі
// той самий, що й раніше, тож переходу даних не потрібно.

import { STORAGE_KEYS, Storage } from './storage.js';

const PREFS = {
  editMode:             { key: STORAGE_KEYS.EDIT_MODE,              def: false },
  startOnFav:           { key: STORAGE_KEYS.START_ON_FAV,           def: false },
  hideInfoBlocks:       { key: STORAGE_KEYS.HIDE_INFO_BLOCKS,       def: false },
  localOnlyFeedback:    { key: STORAGE_KEYS.LOCAL_ONLY_FEEDBACK,    def: false },
  // Доступність (Linka 2026-12-23): один вибір для мапи, карток, пошуку й «Маршруту»
  // (features/liftExits.js): тумблер «Потрібен ліфт» + «Спецпідйомник теж підходить»: none / lifts / hoists. Замість двох колишніх:
  // знака на мапі (metro_map_accessibility) і «Підсвічувати виходи з ліфтами» (metro_highlight_lifts).
  // Поки не обрано: хто обирав спецпідйомники — 'hoists', хто обирав ліфти чи вмикав підсвічування — 'lifts', решта — 'none'
  accessibility:        { key: STORAGE_KEYS.ACCESSIBILITY,          def: 'none',    values: ['none', 'hoists', 'lifts'],
                          legacy: () => {
                            const old = Storage.get(STORAGE_KEYS.MAP_ACCESSIBILITY);
                            if (old === 'hoists') return 'hoists';
                            if (old === 'lifts' || Storage.get(STORAGE_KEYS.HIGHLIGHT_LIFTS) === 'true') return 'lifts';
                            return null;
                          } },
  showIntervals:        { key: STORAGE_KEYS.SHOW_INTERVALS,         def: true },
  // Зупинки наземного транспорту в панелі виходів
  showGroundTransport:  { key: STORAGE_KEYS.SHOW_GROUND_TRANSPORT,  def: true },
  // Зупинки громадського транспорту в пошуку й у «Маршруті» (Linka, 2026-12-17)
  stopsInSearch:        { key: STORAGE_KEYS.STOPS_IN_SEARCH,        def: true },  // типово увімкнено (Linka, 2026-12-21)
  // Маршрутки з OSM у зупинках і «Маршруті» — там багато неточностей (Linka, 2026-12-18)
  minibusesOsm:         { key: STORAGE_KEYS.MINIBUSES_OSM,          def: false },
  // Кнопка «Поточне місцезнаходження» в полі пошуку
  locateInSearch:       { key: STORAGE_KEYS.LOCATE_IN_SEARCH,       def: false },
  // У якому застосунку карт відкривати «Маршрут» з пошуку за адресою (apple — лише iPhone)
  routeMapsApp:         { key: STORAGE_KEYS.ROUTE_MAPS_APP,         def: 'google',  values: ['google', 'osmand'] },  // Apple Maps прибрано (Linka 2026-12-24): збережене 'apple' стає 'google'
  checkinMode:          { key: STORAGE_KEYS.CHECKIN_MODE,           def: true },
  // false — відмітка залежить від попередньої станції (у налаштуваннях «Check-in за попередньою станцією» увімкнено)
  checkinByExit:        { key: STORAGE_KEYS.CHECKIN_BY_EXIT,        def: false },
  // Коли показувати години роботи станції: ніколи / за 2 год до закриття / завжди
  stationHours:         { key: STORAGE_KEYS.SHOW_STATION_HOURS,     def: 'soon',    values: ['never', 'soon', 'always'] },
  // Що рахувати в журналі check-in: станції чи виходи
  checkinByStation:     { key: STORAGE_KEYS.CHECKIN_BY_STATION,     def: 'station', values: ['station', 'exits'] },
  // Вимкнути анімацію. Поки не обрано — як у системі («Вимкнути анімацію» / «Зменшення руху»).
  reduceMotion:         { key: STORAGE_KEYS.REDUCE_MOTION,          def: false,
                          auto: () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches },
  // Дозволити збільшувати сторінку двома пальцями (Доступність)
  pageZoom:             { key: STORAGE_KEYS.PAGE_ZOOM,              def: false },
  // «Вигляд → Зробити елементи керування більш прозорими» (Linka, 2026-12-20): нижня панель
  // і меню «⋮» напівпрозорі
  transparentControls:  { key: STORAGE_KEYS.TRANSPARENT_CONTROLS,   def: false },
  // «Вигляд → Підписи в меню»: текст біля іконок у меню «⋮»
  menuLabels:           { key: STORAGE_KEYS.MENU_LABELS,            def: true },
  // Експеримент (src/features/directionSwitch.js): у картці видно лише блок обраної попередньої станції
  directionSwitch:      { key: STORAGE_KEYS.DIRECTION_SWITCH,       def: false }, // користувачам вимкнено (Linka, 2026-12-21)
};

function _def(name) {
  const def = PREFS[name];
  if (!def) throw new Error(`[prefs] невідоме налаштування ${name}`);
  return def;
}

/** Значення налаштування: boolean або одне з def.values. */
export function getPref(name) {
  const { key, def, values, legacy, auto } = _def(name);
  const raw = Storage.get(key);
  if (values) return values.includes(raw) ? raw : (raw == null && legacy?.()) || def;
  if (raw === 'true')  return true;
  if (raw === 'false') return false;
  return auto ? auto() : def;
}

/** Зберігає налаштування; недозволене значення ігнорується. */
export function setPref(name, value) {
  const { key, values } = _def(name);
  if (values) {
    if (values.includes(value)) Storage.set(key, value);
    return;
  }
  Storage.set(key, String(!!value));
}
