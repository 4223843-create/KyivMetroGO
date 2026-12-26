// Наскрізна перевірка зібраного застосунку в Chromium (npm run e2e після npm run build):
// відкрити → тап по станції → картка → service worker → офлайн-перезавантаження.
// Ловить поломки запуску й service worker, яких не бачать модульні тести.
import { chromium } from 'playwright';
import { spawn }    from 'node:child_process';
import assert       from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PORT = 4174;
const URL  = `http://localhost:${PORT}/`;

// Сам vite, а не через npx: інакше kill() зупинив би лише npx, а сервер лишився б
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
const stop   = () => { try { server.kill(); } catch { /* вже зупинено */ } };

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL)).ok) return; } catch { /* ще стартує */ }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('vite preview не запустився');
}

const step = msg => console.log(`✓ ${msg}`);

try {
  // Зібраний index.html має CSP: скрипти без unsafe-inline/eval, хеш на кожен вбудований (vite.config.js)
  {
    const html = readFileSync('dist/index.html', 'utf8');
    const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
    assert.ok(m, 'немає CSP у dist/index.html');
    const script = m[1].split(';').map(x => x.trim()).find(x => x.startsWith('script-src')) || '';
    assert.ok(!/unsafe-(inline|eval)/.test(script), script);
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)].length;
    assert.equal((script.match(/'sha256-/g) || []).length, inline, 'хеш на кожен вбудований скрипт');
    step('Content-Security-Policy на місці');
  }
  await waitForServer();
  const browser = await chromium.launch();
  const ctx  = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // Порушення Content-Security-Policy (vite.config.js) — теж помилка: щось заблоковано
  page.on('console', m => { if (/Content Security Policy/i.test(m.text())) errors.push(m.text()); });
  // Без першого знайомства (тур перекриває карту) — він має окремі модульні перевірки
  await page.addInitScript(() => localStorage.setItem('CapacitorStorage.metro_tour_done', '1'));

  await page.goto(URL);
  const zone = page.locator('[role="button"][aria-label="Станція Хрещатик"]').first();
  await zone.waitFor({ timeout: 20000 });
  step('карта з зонами станцій');

  await zone.click({ force: true });
  await page.waitForSelector('#stationSheet.sheet-open', { timeout: 5000 });
  assert.equal((await page.textContent('#stationTitleMain')).trim(), 'Хрещатик');
  assert.ok(await page.locator('#sheetBody .pos-pill').count() > 0, 'у картці немає вагонів і дверей');
  step('картка станції відкривається');

  await page.click('#stationSheet .fav-btn-bar');
  await page.waitForSelector('#stationSheet .fav-btn-bar.fav-active', { timeout: 3000 });
  assert.ok(await page.locator('#sheetBody .pos-pill').count() > 0, 'після ♥ картка порожня');
  await page.click('#stationSheet .fav-btn-bar');
  step('♥ у картці не ламає вміст');

  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.getElementById('stationSheet').contains(document.activeElement)),
    'Tab вивів фокус зі шторки');
  step('Tab не виходить зі шторки');

  await page.keyboard.press('Escape');
  await page.waitForSelector('#stationSheet:not(.sheet-open)', { state: 'attached', timeout: 5000 });
  step('Escape закриває картку');

  await page.click('#menuBtn');
  await page.click('#settingsItem');
  await page.waitForSelector('#settingsSheet.sheet-open', { timeout: 5000 });
  // «Очистити дані» — з клавіатури: Enter розгортає, Tab веде до пунктів, порожній каже «… немає»
  await page.focus('#clearDataRow');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#settingsClearFavs', { state: 'visible', timeout: 3000 });
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'settingsClearFavs');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.global-confirm-overlay', { timeout: 3000 });
  await page.keyboard.press('Enter');
  await page.waitForSelector('.global-confirm-overlay', { state: 'detached', timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#settingsSheet:not(.sheet-open)', { state: 'attached', timeout: 5000 });
  step('меню відкриває налаштування');

  await page.click('#favListBtn');
  await page.waitForSelector('#favSheet.sheet-open', { timeout: 5000 });
  await page.click('#favClose');
  await page.waitForSelector('#favSheet:not(.sheet-open)', { state: 'attached', timeout: 5000 });
  step('«Вибране» відкривається і закривається');

  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 })
    .catch(async () => { await page.reload(); });
  step('service worker встановлено');

  // Нова версія даних, поки шторок немає, — застосовується сама, без перезавантаження.
  // У PWA без тосту: слідом за новими даними завжди приходить «Доступна нова версія».
  const original = await (await fetch(URL + 'stations.json')).json();
  /** Віддає сторінці дані з такою версією й назвою Хрещатика і чекає, поки картка її покаже. */
  async function pushStations(bump, name) {
    const data = structuredClone(original);
    data.version = String(Number(original.version) + bump);
    data.stations.find(s => s.name === 'Хрещатик').name = name;
    await ctx.route(/stations\.json/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) }));
    await page.evaluate(() => fetch('./stations.json'));
    await page.waitForTimeout(1500);
    await ctx.unroute(/stations\.json/);
    await zone.click({ force: true });
    await page.waitForSelector('#stationSheet.sheet-open', { timeout: 5000 });
    assert.equal((await page.textContent('#stationTitleMain')).trim(), name, 'нові дані не підхопились');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#stationSheet:not(.sheet-open)', { state: 'attached', timeout: 5000 });
  }
  await pushStations(1, 'Хрещатик тест');
  assert.equal(await page.locator('.app-toast').count(), 0, 'у PWA не має бути тосту про дані');
  await pushStations(2, 'Хрещатик');   // назад, щоб офлайн-перевірка нижче знайшла станцію
  step('нові дані підхоплюються без перезавантаження й без тосту');

  // Пошук адреси: файл адрес вантажиться, закритий вихід 2 Лук'янівської замінено відкритим
  await page.click('#searchBtnTop');
  await page.fill('#searchInput', 'Білоруська 2-А');
  const addr = page.locator('.search-addr').first();
  await addr.waitFor({ timeout: 15000 });
  const addrText = await addr.innerText();
  assert.match(addrText, /Лукʼянівська\s+вихід 1 ·/, addrText);
  await page.keyboard.press('Escape');
  step('пошук адреси веде до відкритого виходу');

  // Закриваючи пошук, застосунок сам викликає history.back(); його popstate приходить уже
  // після відкриття картки й не має її закрити. Далі «Назад» і ✕ працюють як завжди
  const opened = page.locator('#stationSheet.sheet-open');
  const closed = page.locator('#stationSheet:not(.sheet-open)');
  for (const closeCard of [() => page.goBack(), () => page.click('#sheetClose')]) {
    await page.click('#searchBtnTop');
    await page.fill('#searchInput', 'Либідська');
    await page.locator('#searchResults .search-item').first().click();
    await opened.waitFor({ timeout: 5000 });
    await page.waitForTimeout(700);
    assert.equal(await opened.count(), 1, 'картка з пошуку закрилася сама');
    await closeCard();
    await closed.waitFor({ state: 'attached', timeout: 5000 });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => history.state?.isSheetOpen ?? null), null, 'зайвий запис в історії');
  }
  step('станція, обрана в пошуку, лишається відкритою');

  // Повільний телефон: запит уже в полі, а адреси ще вантажаться. Кома не має вважатися
  // чужою розкладкою («,» → «б»), інакше результат не з'являвся до нового вводу
  {
    const slow = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const p = await slow.newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => localStorage.setItem('CapacitorStorage.metro_tour_done', '1'));
    let online = false;
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    await p.route(/\/addresses\.json/, async r => {
      if (!online) return r.abort();
      await hold;
      return r.continue();
    });
    await p.goto(URL);
    await p.locator('[role="button"][aria-label="Станція Хрещатик"]').first().waitFor({ timeout: 20000 });
    await p.click('#searchBtnTop');
    const results = p.locator('#searchResults');
    await p.fill('#searchInput', 'Володимирська, 55');
    await results.getByText('Не вдалося завантажити адреси. Перевірте інтернет').waitFor({ timeout: 5000 });
    online = true;
    await p.fill('#searchInput', 'Володимирська, 57');
    await results.getByText('Дані ще завантажуються…').waitFor({ timeout: 5000 });
    release();
    await p.locator('.search-addr').first().waitFor({ timeout: 15000 });
    assert.match(await p.locator('.search-addr').first().innerText(), /Володимирська, 57/);
    await slow.close();
  }
  step('адреса з комою знаходиться, щойно дані завантажились');

  // Уночі ні метро, ні тролейбуси не їздять: «коли» саме перемикається на ранок, а рядок під
  // часом — про той поїзд чи рейс, від якого справді пораховано показаний маршрут
  {
    const night = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', timezoneId: 'Europe/Kiev' });
    const p = await night.newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.addInitScript(() => localStorage.setItem('CapacitorStorage.metro_tour_done', '1'));
    // Годинник браузера, а не «Емуляція» застосунку: її плашка вгорі перекриває вкладки шторки
    await p.clock.setFixedTime(new Date('2026-12-28T02:30:00+02:00'));
    await p.goto(URL);
    await p.locator('[role="button"][aria-label="Станція Хрещатик"]').first().waitFor({ timeout: 20000 });
    await p.click('#searchBtnTop');
    await p.click('#searchSheet .sheet-tab[data-tab="route"]');
    await p.waitForSelector('#routeSheet.sheet-open', { timeout: 5000 });
    const pick = async (which, query, item) => {
      const field = p.locator('#routeSheet .route-pick-input');
      if (await p.locator(`#routeSheet .route-end[data-pick="${which}"][aria-expanded="false"]`).count()) await p.click(`#routeSheet .route-end[data-pick="${which}"]`);
      await field.fill(query);
      await p.locator(`#routeSheet .route-pick-list ${item}`).first().click({ timeout: 15000 });
    };
    await pick('from', 'вул. Лондонська', '.route-stop-item');
    await pick('to', 'Хрещатик', '.search-item[data-slug]');
    const time = p.locator('#routeSheet .route-when-time');
    await time.waitFor({ timeout: 15000 });
    assert.equal(await p.locator('#emuBanner').count(), 0);
    assert.match(await time.inputValue(), /^0[4-7]:\d\d$/);
    const shown = await p.locator('#routeSheet .route-result').innerText();
    const ride = /Перший (?:автобус|тролейбус|трамвай) (\S+) від зупинки .+ о\s~(\d\d:\d\d)/.exec(shown);
    if (ride) assert.ok(new RegExp(`очікування: \\S+ ${ride[1]} [\\s\\S]*?перший ~${ride[2]}`).test(shown), shown);
    else assert.match(shown, /Перший поїзд від станції .+ о \d\d:\d\d/);
    await p.click('#routeSheet .route-when-btn[data-when="now"]');
    assert.equal(await time.count(), 0, '«Зараз», натиснуте рукою, не лишилось');
    step('уночі «Маршрут» рахує від першого рейсу чи поїзда');

    // Біля виходів уночі в рядку «зараз не ходять» усі маршрути, крім нічних автобусів, удень — навпаки;
    // тап по номеру каже, куди маршрут їде й коли перший рейс
    await p.click('#routeClose');
    await p.click('#searchBtnTop');
    await p.click('#searchSheet .sheet-tab[data-tab="search"]');
    await p.fill('#searchInput', 'Олімпійська');
    await p.locator('#searchResults .search-item').first().click();
    await p.waitForSelector('#stationSheet.sheet-open', { timeout: 5000 });
    const exits = p.locator('.pos-numbered-exits.panel-open');
    const openExits = async () => {
      await p.locator('#stationSheet .fav-tap-target').first().click();
      await exits.locator('.exit-more-transport-toggle').first().click({ timeout: 5000 });
    };
    const chips = () => exits.locator('.exit-route-chip').evaluateAll(all => all.map(c => ({
      night: /Н$/.test(c.firstChild.data), idle: !!c.closest('.exit-routes-idle') })));
    await openExits();
    await exits.locator('.exit-routes-idle').first().waitFor({ state: 'attached', timeout: 15000 });
    const dark = await chips();
    assert.ok(dark.some(c => !c.night) && dark.every(c => c.night !== c.idle), JSON.stringify(dark));
    const first = exits.locator('.exit-routes-idle .exit-route-chip:visible').first();
    const ref = await first.evaluate(c => c.firstChild.data);
    await first.click();
    assert.match(await p.locator('.icon-info-toast').innerText(), new RegExp(`^${ref}: .+\\nперший ~0[4-7]:\\d\\d$`));
    await exits.locator('.pos-numbered-exits-collapse').click();
    await exits.waitFor({ state: 'detached', timeout: 5000 });
    await p.clock.setFixedTime(new Date('2026-12-28T12:00:00+02:00'));
    await openExits();
    const light = await chips();
    assert.ok(light.filter(c => c.idle).length < light.length / 2, JSON.stringify(light));
    await night.close();
  }
  step('біля виходів маршрути, які зараз не ходять, — окремим рядком');

  await ctx.setOffline(true);
  await page.reload();
  await page.locator('[role="button"][aria-label="Станція Хрещатик"]').first().waitFor({ timeout: 15000 });
  step('офлайн-перезавантаження показує карту');

  assert.equal(await page.locator('#offlineBanner').isVisible(), true, 'немає плашки «Офлайн»');
  step('плашка «Офлайн» на місці');

  assert.deepEqual(errors, [], `помилки на сторінці: ${errors.join('; ')}`);
  await browser.close();
  step('без помилок JS');
} finally {
  stop();
}
