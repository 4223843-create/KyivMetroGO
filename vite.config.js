import { defineConfig } from 'vite';
import { VitePWA }      from 'vite-plugin-pwa';
import path             from 'path';
import fs               from 'fs';
import crypto           from 'crypto';

const buildDate = Date.now().toString();

// Схема метро вставляється прямо в index.html під час збірки (і в dev-сервері),
// а не імпортом ?raw у JS: головний скрипт легший на ~138 КБ, і браузер
// розбирає SVG як розмітку, а не як рядок JavaScript.
const MAP_PLACEHOLDER = '<div id="mapInner" class="map-inner"></div>';
function inlineMetroScheme() {
  const file = path.resolve(import.meta.dirname, 'KyivMetroScheme.svg');
  return {
    name: 'inline-metro-scheme',
    configureServer(server) { server.watcher.add(file); },
    transformIndexHtml(html) {
      if (!html.includes(MAP_PLACEHOLDER)) throw new Error('index.html: немає місця для схеми метро (#mapInner)');
      const svg = fs.readFileSync(file, 'utf8').replace(/<\?xml[^>]*>\s*/, '').trim();
      return html.replace(MAP_PLACEHOLDER, `<div id="mapInner" class="map-inner">${svg}</div>`);
    },
  };
}

// Копія stations.json під назвою зі схемою (stations.v1.json). Встановлені
// застосунки Android беруть файл своєї схеми, тож коли формат зміниться
// несумісно (schema 2), старі APK і далі отримуватимуть оновлення в старому
// форматі — якщо поряд публікувати і stations.v1.json (див. data/validateStations.js).
function stationsBySchema() {
  return {
    name: 'stations-by-schema',
    apply: 'build',
    generateBundle() {
      const source = fs.readFileSync(path.resolve(import.meta.dirname, 'public/stations.json'), 'utf8');
      const schema = JSON.parse(source).schema ?? 1;
      this.emitFile({ type: 'asset', fileName: `stations.v${schema}.json`, source });
    },
  };
}

// Content-Security-Policy для зібраного index.html (огляд коду №13). Головне —
// script-src: виконуються лише файли збірки й три вбудовані скрипти index.html
// (за їхніми sha256, порахованими тут). Підкинутий у розмітку <img onerror=…>
// чи <script> з даних не запуститься. Стилі в атрибутах style="…" застосунок
// використовує всюди, тож style-src дозволяє inline. Мережа — будь-який https
// (Formspree, kyiv.digital, Vercel, GitHub Pages, Firebase у режимі розробника).
function contentSecurityPolicy() {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
          .map(m => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
        const csp = [
          "default-src 'self'",
          `script-src 'self' ${hashes.join(' ')}`,
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob: https:",
          "font-src 'self' data:",
          "media-src 'self' data: blob:",
          "connect-src 'self' https: wss:",
          "frame-src https://kyivmetrogo-e6bd8.firebaseapp.com",
          "worker-src 'self'",
          "manifest-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self' https://formspree.io",
        ].join('; ');
        const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
        if (!/<meta charset[^>]*>/i.test(html)) throw new Error('index.html: немає <meta charset> для CSP');
        return html.replace(/(<meta charset[^>]*>)/i, `$1\n  ${meta}`);
      },
    },
  };
}

export default defineConfig({
  base:      './',
  root:      '.',
  publicDir: 'public',

  resolve: {
    alias: {
      // Зручні аліаси для імпортів — без відносних шляхів ../../
      '@core':     path.resolve(import.meta.dirname, 'src/core'),
      '@ui':       path.resolve(import.meta.dirname, 'src/ui'),
      '@data':     path.resolve(import.meta.dirname, 'src/data'),
      '@map':      path.resolve(import.meta.dirname, 'src/map'),
      '@sheets':   path.resolve(import.meta.dirname, 'src/sheets'),
      '@features': path.resolve(import.meta.dirname, 'src/features'),
      '@infra':    path.resolve(import.meta.dirname, 'src/infra'),
    },
  },

  define: {
    __BUILD_DATE__: JSON.stringify(buildDate),
    // Збірка для Google Play (VITE_PLAY_BUILD=1 у CI-завданні aab), див. src/core/build.js
    __PLAY_BUILD__: JSON.stringify(process.env.VITE_PLAY_BUILD === '1'),
  },

  // Явна конфігурація dev-сервера. Без цього Vite сам вгадує порт для
  // WebSocket'а гарячого перезавантаження (HMR) з location.port у браузері —
  // і якщо сторінку відкрито не напряму (проксі, тунель, port-forwarding у
  // хмарному середовищі розробки), вгадування ламається і виникає
  // "Failed to construct 'WebSocket': ...localhost:undefined...".
  // strictPort:true — щоб порт завжди був саме 5173, а не "перший вільний".
  server: {
    host:       true,
    port:       5173,
    strictPort: true,
    hmr: {
      // Якщо все ще падає в вашому середовищі — це означає, що назовні
      // (у браузері) сервер видно на ІНШОМУ порту/хості, ніж 5173 напряму.
      // Тоді розкоментуйте й підставте порт/хост, під яким Vite реально
      // видно ззовні (наприклад, порт, який відкриває тунель чи проксі):
      // clientPort: 443,
      // host: 'your-public-preview-host',
    },
  },

  build: {
    // Явна нижня межа: на старому WebView/Safari новий синтаксис дав би білий екран.
    // Для Android ту саму межу задає android.minWebViewVersion у capacitor.config.json.
    target:        ['chrome90', 'safari15'],
    sourcemap:     false,          // явно вимкнено для production — менший bundle, без витоку коду
    modulePreload: { polyfill: false },
    outDir:        'dist',
    rolldownOptions: {
      input: 'index.html',
      // З production-збірки прибираємо «балакучі» console.log/debug/info (debugger мініфікатор
      // прибирає сам). console.error і console.warn лишаються — без них після релізу
      // не видно причин збоїв.
      treeshake: { manualPureFunctions: ['console.log', 'console.debug', 'console.info'] },
      output: {
        comments: { legal: false },    // без copyright-коментарів з vendor-коду
        entryFileNames: 'assets/[name].[hash].js',
        chunkFileNames: 'assets/[name].[hash].js',
        assetFileNames: 'assets/[name].[hash][extname]',
      },
    },
  },

  plugins: [
    inlineMetroScheme(),
    stationsBySchema(),
    contentSecurityPolicy(),
    VitePWA({
      strategies:      'injectManifest',
      srcDir:          'public',
      filename:        'sw.js',
      manifest:        false,
      // SW реєструє infra/serviceWorker.js лише у веб-версії. Автоматичний
      // registerSW.js реєстрував би його і в застосунку Android/iOS.
      injectRegister:  false,
      injectManifest:  {
        rollupFormat:   'iife',
        injectionPoint: 'self.__WB_MANIFEST',
        globDirectory:  'dist',
        // Іконки теж: без них встановлений офлайн PWA лишився б без значка й заставки.
        globPatterns:   ['**/*.{js,css,html,png,woff2,json}'],
        // Firebase потрібен лише режиму розробника (services/devCloud.js) —
        // не змушуємо кожного користувача завантажувати його при встановленні SW.
        // addresses-geo.json — лише для кнопки «Поточне місцезнаходження» (типово вимкнена):
        // service worker збереже його при першому використанні.
        globIgnores:    ['**/firebaseSync.*.js', '**/addresses-geo.json', '**/stations.v*.json'],
        // addresses.json (~1–2 МБ) — для офлайн-пошуку адрес; ліміт Workbox за замовчуванням 2 МБ
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
});