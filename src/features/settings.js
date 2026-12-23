// ══ FEATURE: НАЛАШТУВАННЯ — UI-ШАР ══
// Відповідальність: відкриття шторки налаштувань, синхронізація тогглів,
// управління темою, check-in, резервними копіями та очищенням даних.

import { STORAGE_KEYS, Storage }   from '../core/storage.js';
import { getPref, setPref } from '../core/prefs.js';
import { applyTheme }              from '../ui/theme.js';
import { setReduceMotion, setPageZoom, setTransparentControls, setMenuLabels } from '../ui/motion.js';
import { initKinematicSwipe }      from '../ui/swipe.js';
import { showSheet, hideSheet, registerSheetRestore }    from '../ui/sheetNav.js';
import { bus }                     from '../core/eventBus.js';
import { state }                   from '../core/state.js';
import { isDevMode, getDevLog }    from './devFlags.js';
import { BackupService }           from '../services/backup.js';

import {
  getFavs, getExitFavs, saveFavs, updateFavDock, clearExitFavs,
} from './favorites/index.js';
import {
  isCheckinMode, getCheckins, updateCheckinDock, invalidateCheckinsCache,
} from './checkin/index.js';
import { stationColor } from '../domain/vestibules.js';
import { IS_APPLE } from './walkRoute.js';

// ══ ТОСТ «CHECK-IN ЩЕ НЕ АКТИВНИЙ» ══════════════════════════

function showCheckinLockToast(rowEl) {
  const existing = document.getElementById('checkinLockToast');
  if (existing) return;

  const rect  = rowEl.getBoundingClientRect();
  const toast = document.createElement('div');
  toast.id        = 'checkinLockToast';
  toast.className = 'dev-mode-toast dev-mode-toast-open';
  toast.style.cssText = `
    position: fixed;
    top: ${rect.top - 45}px;
    left: 50%;
    transform: translateX(-50%);
    bottom: auto;
    z-index: 10000;
  `;
  toast.innerHTML = 'Спершу увімкніть режим <span style="font-variant: small-caps; letter-spacing: 0.04em;">Check-in</span>';
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.classList.remove('dev-mode-toast-open');
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

// ══ ТОСТ-ПОЯСНЕННЯ ДО «ЗА 2 ГОД» ═════════════════════════════

function showHoursSoonToast(btnEl) {
  document.getElementById('hoursSoonToast')?.remove();
  const rect  = btnEl.getBoundingClientRect();
  const toast = document.createElement('div');
  toast.id        = 'hoursSoonToast';
  toast.className = 'dev-mode-toast dev-mode-toast-open';
  toast.style.cssText = `
    position: fixed;
    top: ${rect.top - 60}px;
    left: 50%;
    transform: translateX(-50%);
    bottom: auto;
    z-index: 10000;
    width: max-content;
    max-width: calc(100vw - 32px);
    text-align: center;
  `;
  toast.innerHTML = 'За 2 години до закриття –<br>впродовж 2 годин після відкриття';
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.classList.remove('dev-mode-toast-open');
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// ══ ВІДКРИТТЯ ШТОРКИ НАЛАШТУВАНЬ ══════════════════════════════

/** Відкриває шторку налаштувань. При першому виклику — ліниво створює DOM з template. */
// «Check-in за попередньою станцією» має сенс лише для статистики за виходами
function _syncCheckinByExitRow() {
  const hide = getPref('checkinByStation') !== 'exits';
  for (const id of ['checkinByExitRule', 'checkinByExitRow']) {
    document.getElementById(id)?.classList.toggle('is-hidden', hide);
  }
}

// «Назад» (ui/sheetNav.js) відкриває це вікно знову
registerSheetRestore('settingsSheet', () => ({ reopen: () => openSettingsSheet() }));

// Перехід із «Про застосунок» («…в налаштуваннях»): до якої картки прокрутити
const FOCUS_TARGETS = {
  accessibility: 'settingsMapAccessibilitySeg',
  checkin:       'settingsCheckinToggle',
  edit:          'settingsEditModeToggle',
};

function _focusCard(sheetEl, focus) {
  const card = document.getElementById(FOCUS_TARGETS[focus])?.closest('.settings-card');
  if (!card) return;
  const body = sheetEl.querySelector('.sheet-body');
  if (body) body.scrollTop = Math.max(0, card.offsetTop - body.offsetTop - 12);
  card.classList.add('settings-card-flash');
  window.setTimeout(() => card.classList.remove('settings-card-flash'), 1600);
}

/** @param {{ focus?: keyof typeof FOCUS_TARGETS }} [opts] */
export function openSettingsSheet({ focus } = {}) {
  let settingsSheet  = document.getElementById('settingsSheet');

  if (!settingsSheet) {
    settingsSheet = document.createElement('div');
    settingsSheet.id        = 'settingsSheet';
    settingsSheet.className = 'station-sheet settings-station-sheet';
    const tpl = document.getElementById('tpl-settings-sheet');
    settingsSheet.appendChild(tpl.content.cloneNode(true));
    document.body.appendChild(settingsSheet);

    // ── Тема ──
    document.getElementById('settingsThemeSeg')?.querySelectorAll('.settings-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => applyTheme(btn.dataset.themeVal));
    });
    applyTheme(null, false);

    // ── Стартовий екран ──
    const startSegButtons = document.querySelectorAll('#settingsStartSeg .settings-seg-btn');
    if (startSegButtons.length > 0) {
      startSegButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.startVal;
          setPref('startOnFav', val === 'true');
          startSegButtons.forEach(b => b.classList.remove('is-active'));
          btn.classList.add('is-active');
          if (val === 'true') bus.emit('fav:dismiss-hint');
        });
      });
    }

    const editModeToggle = document.getElementById('settingsEditModeToggle');
    if (editModeToggle) {
      editModeToggle.checked = getPref('editMode');
      editModeToggle.addEventListener('change', e => {
        const isEditOn = e.target.checked;
        setPref('editMode', isEditOn);
        
        // Показуємо/приховуємо рядок "Локальні зміни"
        const localFbRow = document.getElementById('settingsLocalFbRow');
        if (localFbRow) localFbRow.classList.toggle('is-hidden', !isEditOn);
      });
    }
    document.getElementById('settingsGoEdit')?.addEventListener('click', () => {
      bus.emit('sheet:open-feedback');   // «назад» у формі повертає в налаштування
    });




    // ── Інтервали руху та години роботи станції (панель годинника) ──
    const showIntervalsToggle = document.getElementById('settingsShowIntervalsToggle');
    if (showIntervalsToggle) {
      showIntervalsToggle.addEventListener('change', e => {
        setPref('showIntervals', e.target.checked);
        bus.emit('station:clock-settings');
      });
    }
    document.getElementById('settingsShowGroundTransportToggle')?.addEventListener('change', e => {
      setPref('showGroundTransport', e.target.checked);
    });
    document.getElementById('settingsDirectionSwitchToggle')?.addEventListener('change', e => {
      setPref('directionSwitch', e.target.checked);
    });
    document.getElementById('settingsStopsInSearchToggle')?.addEventListener('change', e => {
      setPref('stopsInSearch', e.target.checked);
    });
    document.getElementById('settingsMinibusesOsmToggle')?.addEventListener('change', e => {
      setPref('minibusesOsm', e.target.checked);
      import('./stopSearch.js').then(m => m.refreshGroundStops());
    });
    document.getElementById('settingsLocateToggle')?.addEventListener('change', e => {
      setPref('locateInSearch', e.target.checked);
      if (e.target.checked) import('./currentLocation.js').then(m => m.prefetchAddressGeo());
    });
    const hoursSeg = document.getElementById('settingsStationHoursSeg');
    hoursSeg?.querySelectorAll('.settings-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        setPref('stationHours', btn.dataset.hoursVal);
        hoursSeg.querySelectorAll('.settings-seg-btn').forEach(b => b.classList.toggle('is-active', b === btn));
        bus.emit('station:clock-settings');
        if (btn.dataset.hoursVal === 'soon') showHoursSoonToast(btn);
      });
    });

    document.getElementById('settingsPageZoomToggle')
      ?.addEventListener('change', e => setPageZoom(e.target.checked));

    const hideNoLiftToggle = document.getElementById('settingsHideNoLiftToggle');
    if (hideNoLiftToggle) {
      hideNoLiftToggle.checked = getPref('hideNoLift');
      hideNoLiftToggle.addEventListener('change', e => {
        setPref('hideNoLift', e.target.checked);
        bus.emit('station:refresh');
      });
    }

    // ── Застосунок карт для «Маршруту» в пошуку за адресою ──
    const mapsAppSeg = document.getElementById('settingsMapsAppSeg');
    mapsAppSeg?.querySelectorAll('.settings-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        setPref('routeMapsApp', btn.dataset.mapsApp);
        mapsAppSeg.querySelectorAll('.settings-seg-btn').forEach(b => b.classList.toggle('is-active', b === btn));
      });
    });

    // ── Знак колісного крісла на карті та в картках станцій ──
    const mapAccSeg = document.getElementById('settingsMapAccessibilitySeg');
    mapAccSeg?.querySelectorAll('.settings-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        setPref('mapAccessibility', btn.dataset.mapAccVal);
        mapAccSeg.querySelectorAll('.settings-seg-btn').forEach(b => b.classList.toggle('is-active', b === btn));
        bus.emit('map:update-accessibility');
        bus.emit('station:refresh');
      });
    });

    // ── Закрити ──
    document.getElementById('settingsClose').addEventListener('click', () => {
      hideSheet(settingsSheet);
    });

    // ── Check-in головний ──
    const checkinToggle = document.getElementById('settingsCheckinToggle');
    if (checkinToggle) {
      checkinToggle.checked = isCheckinMode();
      checkinToggle.addEventListener('change', e => {
        const isMainOn    = e.target.checked;
        const collapsible = document.getElementById('settingsCheckinCollapsible');
        collapsible?.classList.toggle('is-hidden', !isMainOn);
        setPref('checkinMode', isMainOn);
        updateCheckinDock();
        const currentSlug = document.getElementById('stationSheet').classList.contains('sheet-open')
          ? (state.currentStationSlug ?? null)
          : null;

        if (currentSlug) {
          const color = stationColor(state.stationsData?.[currentSlug]);
          const sheet = document.getElementById('stationSheet');
          sheet.querySelectorAll('.row-checkin-btn').forEach(btn => btn.remove());
          // Без Check-in обробник лише сховає пін угорі картки
          bus.emit('checkin:attach-buttons', { sheetEl: sheet, slug: currentSlug, color });
        }

        bus.emit('map:sync-checkins');
      });
    }

    // ── Check-in штриховка ──
    const hatchToggle = document.getElementById('settingsCheckinHatchToggle');
    if (hatchToggle) {
      hatchToggle.checked = Storage.get(STORAGE_KEYS.CHECKIN_HATCH) !== 'false';
      hatchToggle.addEventListener('change', e => {
        Storage.set(STORAGE_KEYS.CHECKIN_HATCH, String(e.target.checked));
        bus.emit('map:sync-checkins');
      });
    }

    // ── Check-in по виходах ──
    const statSeg = document.getElementById('settingsCheckinStatSeg');
    if (statSeg) {
      const initStat = getPref('checkinByStation');
      statSeg.querySelectorAll('.settings-seg-btn').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.statVal === initStat);
        btn.addEventListener('click', () => {
          setPref('checkinByStation', btn.dataset.statVal);
          statSeg.querySelectorAll('.settings-seg-btn').forEach(b =>
            b.classList.toggle('is-active', b === btn)
          );
          _syncCheckinByExitRow();
          // Пін угорі картки ↔ піни біля виходів, штриховка карти
          bus.emit('station:refresh');
          bus.emit('map:sync-checkins');
        });
      });
    }

    // Ініціалізація та збереження тумблера чекінів по виходах
    const checkinByExitToggle = document.getElementById('settingsCheckinByExitToggle');
    if (checkinByExitToggle) {
      // Тумблер «Check-in за попередньою станцією» — обернене значення checkinByExit
      checkinByExitToggle.checked = !getPref('checkinByExit');
      checkinByExitToggle.addEventListener('change', e => {
        setPref('checkinByExit', !e.target.checked);
      });
    }

    // ── Приховати інформаційні блоки ──
    // ── Локальні зміни: правки не надсилаються розробнику ──
    const localFbToggle = document.getElementById('settingsLocalFeedbackToggle');
    if (localFbToggle) {
      localFbToggle.addEventListener('change', e => {
        setPref('localOnlyFeedback', e.target.checked);
      });
    }

    const reduceMotionToggle = document.getElementById('settingsReduceMotionToggle');
    reduceMotionToggle?.addEventListener('change', e => setReduceMotion(e.target.checked));

    document.getElementById('settingsTransparentControlsToggle')
      ?.addEventListener('change', e => setTransparentControls(e.target.checked));
    // «більше тексту» / «більше кнопок» (pref menuLabels: true — тексту)
    const labelsSeg = document.querySelectorAll('#settingsMenuLabelsSeg .settings-seg-btn');
    labelsSeg.forEach(btn => btn.addEventListener('click', () => {
      setMenuLabels(btn.dataset.labelsVal === 'true');
      labelsSeg.forEach(b => b.classList.toggle('is-active', b === btn));
    }));

    const hideInfoToggle = document.getElementById('settingsHideInfoToggle');
    if (hideInfoToggle) {
      hideInfoToggle.checked = getPref('hideInfoBlocks');
      hideInfoToggle.addEventListener('change', e =>
        setPref('hideInfoBlocks', e.target.checked)
      );
    }

    // ── Очистити Вибране ──
    document.getElementById('settingsClearFavs')?.addEventListener('click', e => {
      e.stopPropagation();
      if (e.currentTarget.getAttribute('aria-disabled') === 'true') {
        bus.emit('ui:confirm', {
          message:  '<span style="font-variant: small-caps; letter-spacing: 0.04em;">Вибраного</span> немає',
          onYes:    () => {},
          labelYes: 'Зрозуміло',
          labelNo:  '',
          styleYes: 'confirm-btn-neutral',
          styleNo:  '',
        });
        return;
      }
      bus.emit('ui:confirm', {
        message: 'Очистити <span style="font-variant: small-caps; letter-spacing: 0.04em;">Вибране</span>?',
        onYes:   () => {
          saveFavs([]);
          clearExitFavs();
          updateFavDock();
          bus.emit('station:refresh');
          setTimeout(() => document.getElementById('settingsClose').click(), 180);
        },
        labelYes: 'Очистити',
        labelNo:  'Скасувати',
        styleYes: 'confirm-btn-discard',
        styleNo:  'confirm-btn-save',
      });
    });

    // ── Очистити Check-in ──
    document.getElementById('settingsClearCheckin')?.addEventListener('click', e => {
      e.stopPropagation();
      if (e.currentTarget.getAttribute('aria-disabled') === 'true') {
        bus.emit('ui:confirm', {
          message:  'Список Check-in порожній',
          onYes:    () => {},
          labelYes: 'Зрозуміло',
          labelNo:  '',
          styleYes: 'confirm-btn-neutral',
          styleNo:  '',
        });
        return;
      }
      bus.emit('ui:confirm', {
        message: 'Очистити історію Check-in?',
        onYes:   () => {
          Storage.remove(STORAGE_KEYS.CHECKINS);
          invalidateCheckinsCache();
          updateCheckinDock();
          bus.emit('map:sync-checkins');
          setTimeout(() => document.getElementById('settingsClose').click(), 180);
        },
        labelYes: 'Очистити',
        labelNo:  'Скасувати',
        styleYes: 'confirm-btn-discard',
        styleNo:  'confirm-btn-save',
      });
    });

    // ── Очистити локальні зміни ──
    document.getElementById('settingsClearLocalEdits')?.addEventListener('click', e => {
      e.stopPropagation();
      if (e.currentTarget.getAttribute('aria-disabled') === 'true') {
        bus.emit('ui:confirm', {
          message:  'Немає збережених даних',
          onYes:    () => {},
          labelYes: 'Зрозуміло',
          labelNo:  '',
          styleYes: 'confirm-btn-neutral',
          styleNo:  '',
        });
        return;
      }
      bus.emit('ui:confirm', {
        message: 'Очистити всі дані користувача (<span style="font-variant:small-caps;letter-spacing:0.04em">Вибране</span>, <span style="font-variant:small-caps;letter-spacing:0.04em">Check-in</span>, назви виходів)?',
        onYes:   () => {
          Storage.remove(STORAGE_KEYS.FAVS);
          Storage.remove(STORAGE_KEYS.EXIT_FAVS);
          Storage.remove(STORAGE_KEYS.CHECKINS);
          Storage.remove(STORAGE_KEYS.LOCAL_EDITS);
          Storage.remove(STORAGE_KEYS.EXIT_LABELS);
          Storage.remove(STORAGE_KEYS.FAV_ROWS_ORDER);
          setTimeout(() => {
            document.getElementById('settingsClose').click();
            setTimeout(() => Storage.flush().then(() => window.location.reload()), 300);
          }, 180);
        },
        labelYes: 'Очистити',
        labelNo:  'Скасувати',
        styleYes: 'confirm-btn-discard',
        styleNo:  'confirm-btn-save',
      });
    });

    // ── Dropdown «Очистити дані» ──
    const clearDataRow      = settingsSheet.querySelector('#clearDataRow');
    const clearDataDropdown = settingsSheet.querySelector('#clearDataDropdown');
    const clearDataChevron  = settingsSheet.querySelector('#clearDataChevron');
    clearDataRow?.addEventListener('click', () => {
      const isOpen = clearDataDropdown.classList.toggle('open');
      clearDataChevron.classList.toggle('open', isOpen);
      clearDataRow.setAttribute('aria-expanded', String(isOpen));
    });

    // ── Клік по картці ──
    settingsSheet.querySelectorAll('.settings-card').forEach(card => {
      card.addEventListener('click', e => {
        if (e.target.closest('button, a')) return;
        const row = e.target.closest('.settings-row');
        if (!row) return;

        const isExitsRow = row.id === 'checkinExitsRow';
        const isMainOn   = document.getElementById('settingsCheckinToggle')?.checked;
        if (isExitsRow && !isMainOn) {
          e.preventDefault();
          showCheckinLockToast(row);
          return;
        }

        e.preventDefault();
        const input = row.querySelector('input[type="checkbox"]');
        if (input) {
          input.checked = !input.checked;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    });

    // ── Кінематичний свайп ──
    initKinematicSwipe(settingsSheet, settingsSheet.querySelector('.sheet-body'), () => {
      document.getElementById('settingsClose').click();
    });

    // ── Експорт ──
    document.getElementById('settingsExport')?.addEventListener('click', async e => {
      e.stopPropagation();
      try {
        await BackupService.exportData({ devLog: isDevMode() ? getDevLog() : null });
      } catch {
        bus.emit('ui:confirm', {
          message:  'Не вдалося створити файл резервної копії',
          onYes:    () => {},
          labelYes: 'Зрозуміло',
          styleYes: 'confirm-btn-save',
        });
      }
    });

    // ── Імпорт ──
    document.getElementById('settingsImport')?.addEventListener('click', async e => {
      e.stopPropagation();
      const result = await BackupService.pickAndValidateBackup();
      if (result.status === 'cancelled') return;

      if (result.status === 'invalid' || result.status === 'error') {
        bus.emit('ui:confirm', {
          message:  result.reason ?? 'Не вдалося прочитати файл',
          onYes:    () => {},
          labelYes: 'Зрозуміло',
          styleYes: 'confirm-btn-save',
        });
        return;
      }

      bus.emit('ui:confirm', {
        message:  'Відновити дані з цього файлу? Поточні налаштування, Вибране та Check-in будуть замінені',
        onYes:    () => BackupService.restoreAndReload(result.data),
        onNo:     () => {},
        labelYes: 'Відновити',
        labelNo:  'Скасувати',
        styleYes: 'confirm-btn-save',
        styleNo:  'confirm-btn-discard',
      });
    });
  }

  // ── Синхронізація стану тогглів при кожному відкритті ──
  function syncToggles() {
    const isMainOn    = isCheckinMode();
    const collapsible = document.getElementById('settingsCheckinCollapsible');
    if (collapsible) collapsible.classList.toggle('is-hidden', !isMainOn);

    const hatchTgl = document.getElementById('settingsCheckinHatchToggle');
    if (hatchTgl) hatchTgl.checked = Storage.get(STORAGE_KEYS.CHECKIN_HATCH) !== 'false';

    const savedStart = String(getPref('startOnFav'));
    document.querySelectorAll('#settingsStartSeg .settings-seg-btn').forEach(btn =>
      btn.classList.toggle('is-active', btn.dataset.startVal === savedStart)
    );

    const savedStat = getPref('checkinByStation');
    document.querySelectorAll('#settingsCheckinStatSeg .settings-seg-btn').forEach(btn =>
      btn.classList.toggle('is-active', btn.dataset.statVal === savedStat)
    );
    _syncCheckinByExitRow();

    const eX = document.getElementById('settingsCheckinByExitToggle');
    if (eX) eX.checked = !getPref('checkinByExit');

    const isEditOn = getPref('editMode');
    const localFbRow = document.getElementById('settingsLocalFbRow');
    if (localFbRow) localFbRow.classList.toggle('is-hidden', !isEditOn);

    const c  = document.getElementById('settingsCheckinToggle');
    const l  = document.getElementById('settingsLocalFeedbackToggle');
    const h  = document.getElementById('settingsHideInfoToggle');
    const em = document.getElementById('settingsEditModeToggle');
    const nl = document.getElementById('settingsHideNoLiftToggle');

    if (c)  c.checked  = isMainOn;
    if (l)  l.checked  = getPref('localOnlyFeedback');
    if (h)  h.checked  = getPref('hideInfoBlocks');
    const rm = document.getElementById('settingsReduceMotionToggle');
    if (rm) rm.checked = getPref('reduceMotion');
    const tc = document.getElementById('settingsTransparentControlsToggle');
    if (tc) tc.checked = getPref('transparentControls');
    document.querySelectorAll('#settingsMenuLabelsSeg .settings-seg-btn').forEach(btn =>
      btn.classList.toggle('is-active', btn.dataset.labelsVal === String(getPref('menuLabels'))));
    if (em) em.checked = isEditOn;
    if (nl) nl.checked = getPref('hideNoLift');
    const pz = document.getElementById('settingsPageZoomToggle');
    if (pz) pz.checked = getPref('pageZoom');

    const si = document.getElementById('settingsShowIntervalsToggle');
    if (si) si.checked = getPref('showIntervals');
    const gt = document.getElementById('settingsShowGroundTransportToggle');
    if (gt) gt.checked = getPref('showGroundTransport');
    const ds = document.getElementById('settingsDirectionSwitchToggle');
    if (ds) ds.checked = getPref('directionSwitch');
    const sis = /** @type {HTMLInputElement|null} */ (document.getElementById('settingsStopsInSearchToggle'));
    if (sis) sis.checked = getPref('stopsInSearch');
    const mbo = /** @type {HTMLInputElement|null} */ (document.getElementById('settingsMinibusesOsmToggle'));
    if (mbo) mbo.checked = getPref('minibusesOsm');
    const lc = document.getElementById('settingsLocateToggle');
    if (lc) lc.checked = getPref('locateInSearch');
    const hoursMode = getPref('stationHours');
    document.querySelectorAll('#settingsStationHoursSeg .settings-seg-btn').forEach(b =>
      b.classList.toggle('is-active', b.dataset.hoursVal === hoursMode));

    const clearFavsBtn    = document.getElementById('settingsClearFavs');
    const clearCheckinBtn = document.getElementById('settingsClearCheckin');
    const clearLocalBtn   = document.getElementById('settingsClearLocalEdits');
    const hasFavs         = getExitFavs().length > 0 || getFavs().length > 0;
    const hasCheckins     = Object.keys(getCheckins()).length > 0;
    const hasAnyData      = BackupService.hasUserData();

    // aria-disabled, а не disabled: тап по порожній категорії показує «… немає»; візуально — клас is-empty
    [[clearFavsBtn, !hasFavs], [clearCheckinBtn, !hasCheckins], [clearLocalBtn, !hasAnyData]]
      .forEach(([btn, empty]) => {
        if (!btn) return;
        btn.setAttribute('aria-disabled', String(empty));
        btn.classList.toggle('is-empty', empty);
      });

    const appleBtn = document.querySelector('#settingsMapsAppSeg [data-maps-app="apple"]');
    if (appleBtn) appleBtn.hidden = !IS_APPLE;
    const prefApp = getPref('routeMapsApp');
    const mapsApp = prefApp === 'apple' && !IS_APPLE ? 'google' : prefApp;
    document.querySelectorAll('#settingsMapsAppSeg .settings-seg-btn').forEach(b =>
      b.classList.toggle('is-active', b.dataset.mapsApp === mapsApp));

    // Картка «Режим розробника» в кінці — лише розробнику (Linka, 2026-12-21)
    const devCard = document.getElementById('settingsDevCard');
    if (devCard) devCard.hidden = !isDevMode();

    const mapAcc = getPref('mapAccessibility');
    document.querySelectorAll('#settingsMapAccessibilitySeg .settings-seg-btn').forEach(b =>
      b.classList.toggle('is-active', b.dataset.mapAccVal === mapAcc));
  }

  syncToggles();

  showSheet(settingsSheet);
  if (focus) requestAnimationFrame(() => _focusCard(settingsSheet, focus));
}
