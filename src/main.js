// ══ ГОЛОВНА ТОЧКА ВХОДУ (MAIN) ══

import './core/polyfills.js';             // першим: старі WebView і Safari
import { STORAGE_KEYS, Storage }          from './core/storage.js';
import { getPref } from './core/prefs.js';
import { applyTheme }                     from './ui/theme.js';
import { applyReduceMotion, applyPageZoom, applyTransparentControls, applyMenuLabels } from './ui/motion.js';
import { configureEdgeToEdge }            from './ui/system.js';
import { initMap }                        from './map/mapInit.js';
import { reloadStationsData, loadedStationsVersion } from './data/stations.js';
import { showStartupError }               from './ui/startupError.js';
import { updateFavDock, openFavSheet, initFavorites } from './features/favorites/index.js';
import { updateCheckinDock, initCheckin }  from './features/checkin/index.js';
import { initFeedback }                   from './features/feedback/index.js';
import { initLocalEdits }                 from './data/localEdits.js';
import { openSearchSheet }                from './features/search.js';
import { registerServiceWorker }          from './infra/serviceWorker.js';
import { initOfflineBanner }              from './infra/offline.js';
import { initUpdateToasts }               from './infra/swUpdate.js';
import { initResumeUpdates }              from './infra/resumeUpdates.js';
import { initMapGestures }                from './map/mapGestures.js';
import { initMapInteraction }             from './map/mapInteraction.js';
import { initSheetsManager }              from './sheets/sheetsManager.js';
import { initConfirmDialogs }             from './ui/confirm.js';
import { initAppControls }                from './app.js';
import { updateDevMenuButtonVisibility, runEmulationStartup } from './features/devHooks.js';
import { isDevMode }                      from './features/devFlags.js';
import { maybeStartTour }                 from './features/tour.js';
import { initVestibuleReports }           from './services/vestibuleReports.js';
import { initFeedbackOutbox }             from './services/feedbackOutbox.js';
import { initAirAlert }                   from './services/airAlert.js';
import { initAirAlertBanner }             from './infra/airAlertBanner.js';
import { takeCardToRestore }              from './infra/restoreCard.js';
import { initFavWidget }                  from './infra/favWidget.js';
import { openStation, initStationSheet }  from './sheets/stationSheet.js';
import { startupSlug, hasStation }        from './core/state.js';
import { bus }                            from './core/eventBus.js';

// Явний запуск модулів: при імпорті вони нічого не вмикають. Виклики — до
// завантаження даних (bootstrap нижче), бо частина підписана на data:stations-hydrated.
initOfflineBanner();
initUpdateToasts();
initResumeUpdates();
initLocalEdits();       // до карти: та має бачити дані вже з правками
initMapGestures();
initMapInteraction();
initStationSheet();
initFeedback();
initCheckin();
initFavorites();
initSheetsManager();
initConfirmDialogs();
initAppControls();
initAirAlertBanner();
initAirAlert();          // тривога: сірі станції, що під час неї не працюють, і плашка вгорі

/** Гарантовано приховує заставку — викликається з обробників помилок. */
function releaseStartupLoader() {
  document.getElementById('mapViewport')?.classList.remove('is-loading');
  document.getElementById('startupLoader')?.classList.add('hidden');
}

// Глобальне перехоплення раптових помилок
window.addEventListener('unhandledrejection', e => { 
  // Ігноруємо помилки підключення розробницького сервера Vite HMR до WebSockets
  if (e.reason?.message?.includes('WebSocket') || String(e.reason).includes('string was specified')) return;

  console.error('[startup] unhandled rejection', e.reason); 
  releaseStartupLoader(); 
});
window.addEventListener('error', e => { 
  console.error('[startup] unhandled error', e.error); 
  releaseStartupLoader(); 
});

// ── ЯДРО ЗАПУСКУ ДОДАТКУ ─────────────────────────────────────
/**
 * Послідовно ініціалізує Storage, тему, карту, дані та UI.
 * Критична секція: будь-яка необроблена помилка тут → alert + видимий лоадер.
 */
async function bootstrap() {
  try {
    await Storage.init();
    initVestibuleReports(); // дослати листи про відкриті вестибюлі з минулого запуску
    initFeedbackOutbox();   // і правки станцій, що не пішли без мережі

    // 🛠️ ВСТАНОВЛЕНО СИСТЕМНУ ТЕМУ ЗА ЗАМОВЧУВАННЯМ
    // Передаємо false другим параметром, щоб не фіксувати світлу/темну тему в базі при першому старті
    const savedTheme = Storage.get(STORAGE_KEYS.THEME) || 'system';
    applyTheme(savedTheme, false);
    applyReduceMotion();
    applyTransparentControls();
    applyMenuLabels();
    applyPageZoom();

    initMap();
    await configureEdgeToEdge();
    
    await reloadStationsData();
    await runEmulationStartup();

    updateCheckinDock();
    updateFavDock();
    initFavWidget(slug => {
      openStation(slug);
      bus.emit('map:center-station', { slug });
    });
    updateDevMenuButtonVisibility(); // тільки тепер Storage реально завантажено — раніше в app.js це завжди бачило "вимкнено"
    // Секундомір розробника йшов до перезапуску — повертаємо плашку
    if (!__PLAY_BUILD__ && isDevMode() && Storage.get(STORAGE_KEYS.DEV_STOPWATCH)) {
      import('./features/devmode/stopwatch.js').then(m => m.initStopwatch()).catch(() => {});
    }

    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');

    // Телефон вивантажив застосунок у фоні — повертаємо картку, яка була відкрита
    const saved   = takeCardToRestore(); // забираємо завжди, щоб не спрацював пізніше
    const restore = action || startupSlug ? null : saved;
    const restoreSlug = restore && hasStation(restore.slug) ? restore.slug : null;

    if      (action === 'search') openSearchSheet();
    else if (action === 'fav')    openFavSheet();
    else if (restoreSlug) {
      openStation(restoreSlug);
      bus.emit('map:center-station', { slug: restoreSlug });
      requestAnimationFrame(() => {
        const body = document.getElementById('sheetBody');
        if (body) body.scrollTop = restore.scroll;
      });
    }
    else if (getPref('startOnFav')) openFavSheet();

    if (action) window.history.replaceState({}, document.title, window.location.pathname);
    else if (!restoreSlug) maybeStartTour();

  } catch (err) {
    console.error('[startup] bootstrap failed', err);
    releaseStartupLoader();
    showStartupError(err, loadedStationsVersion());
  }
}

bootstrap();
registerServiceWorker();